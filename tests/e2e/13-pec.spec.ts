import { expect, test, type Page } from "@playwright/test";
import { accedi, attendi, creaCliente, db, SERVIZI, sedeDiProva } from "../supporto/aiuti";

/** Percorso della cartella di un documento, es. "PEC / 10DIC26". */
async function cartellaDi(clientId: string, nomeLike: string) {
  const { data: doc } = await db.from("documents").select("folder_id").eq("client_id", clientId).like("nome", nomeLike).single();
  const parti: string[] = [];
  let id: string | null = doc!.folder_id;
  while (id) {
    const { data: f } = await db.from("folders").select("nome, parent_id").eq("id", id).single();
    parti.unshift(f!.nome);
    id = f!.parent_id;
  }
  return parti.join(" / ");
}
const MESI = ["GEN", "FEB", "MAR", "APR", "MAG", "GIU", "LUG", "AGO", "SET", "OTT", "NOV", "DIC"];
const oggiCartella = () => {
  const [a, m, g] = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).split("-");
  return `PEC / ${g}${MESI[Number(m) - 1]}${a.slice(2)}`;
};

/**
 * PEC con la casella finta di servizi-finti.mjs (formato delle buste e delle ricevute come Legalmail).
 * Nessun dato reale: nomi e indirizzi sono inventati.
 */
const CASELLA = "studio@pec.test";
const UFFICIO = "immigrazione.prefettura@pec.interno.it";

async function inArrivo(p: { da: string; oggetto: string; testo: string; allegati?: { filename: string; content: string; contentType?: string }[] }) {
  await fetch(`${SERVIZI}/__pec/arrivo`, { method: "POST", body: JSON.stringify({ a: CASELLA, ...p }) });
}
async function inInviate(p: { a: string; oggetto: string; testo: string }) {
  await fetch(`${SERVIZI}/__pec/inviate`, { method: "POST", body: JSON.stringify({ da: CASELLA, ...p }) });
}
async function controlla(page: Page) {
  await page.goto("/pec");
  await page.getByRole("button", { name: "Controlla ora" }).click();
  await expect(page.getByText(/Letti \d+ messaggi/)).toBeVisible();
}

test.describe.configure({ mode: "serial" });

/** Nessuna casella collegata, nessuna PEC e nessun cliente di queste prove: così anche un nuovo tentativo riparte pulito. */
async function ripulisci() {
  await db.from("offices").update({ pec_indirizzo: null, pec_ultimo_controllo: null, pec_errore: null }).not("id", "is", null);
  await db.from("office_secrets").update({ pec_password_cifrata: null, pec_uid_arrivo: 0, pec_uid_inviate: 0 }).not("office_id", "is", null);
  await db.from("pec_messaggi").delete().not("id", "is", null);
  await db.from("clients").delete().in("cognome", ["Zahrani", "Belmonte", "Haddadi", "Marouani", "Ouedraogo", "Elserafo", "Valverdi", "Chafkou", "Brahimou"]);
  await db.from("offices").delete().in("nome", ["Sede dei clienti", "Seconda sede"]);
}

test.beforeAll(async () => {
  await fetch(`${SERVIZI}/__azzera`, { method: "POST" });
  await ripulisci();
});

// le altre prove non devono trovare una casella collegata
test.afterAll(ripulisci);

test("casella PEC: collegamento, PEC assegnata da sola alla pratica, smistamento a mano", async ({ page }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Fatima", cognome: "Zahrani" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Cittadinanza" }).select("id").single();
  const altro = await creaCliente({ nome: "Karim", cognome: "Belmonte" });

  await accedi(page);
  await page.goto("/impostazioni");
  const pec = page.locator("#pec");
  await pec.locator("[name=pec_indirizzo]").fill(CASELLA);
  await pec.locator("[name=pec_password]").fill("Password-Legalmail-1");
  await pec.getByRole("button", { name: "Salva casella PEC" }).click();
  await expect(pec.getByText("Casella PEC salvata")).toBeVisible();
  // la password è salvata cifrata e non torna mai nella pagina
  const { data: segreti } = await db.from("office_secrets").select("pec_password_cifrata").eq("office_id", sede).single();
  expect(segreti!.pec_password_cifrata).toMatch(/^v1\./);
  expect(segreti!.pec_password_cifrata).not.toContain("Password-Legalmail-1");
  await page.reload();
  expect(await page.content()).not.toContain("Password-Legalmail-1");
  await page.locator("#pec").getByRole("button", { name: "Prova collegamento" }).click();
  await expect(page.locator("#pec").getByText("Collegamento riuscito")).toBeVisible();

  await inArrivo({
    da: "protocollo.prefettura@pec.interno.it",
    oggetto: "Convocazione ZAHRANI Fatima - cittadinanza",
    testo: "Si comunica che la S.V. è convocata per il giuramento.",
    allegati: [{ filename: "convocazione.pdf", content: "%PDF-1.4 prova", contentType: "application/pdf" }],
  });
  await inArrivo({ da: "info@pec.esempio.it", oggetto: "Comunicazione generica", testo: "Nessun riferimento a clienti." });
  await controlla(page);

  // PEC riconosciuta: nella pratica giusta, con allegato, nota nel diario e attività
  const pecCliente = await attendi(
    async () => (await db.from("pec_messaggi").select("*").eq("client_id", cliente).maybeSingle()).data,
    "PEC assegnata al cliente",
  );
  expect(pecCliente.case_id).toBe(pratica!.id);
  expect(pecCliente.smistamento).toBe("automatica");
  const { data: doc } = await db.from("documents").select("nome, case_id").eq("client_id", cliente).eq("nome", "convocazione.pdf").single();
  expect(doc!.case_id).toBe(pratica!.id);
  // come in TeamSystem: PEC / giorno, con il messaggio originale firmato accanto agli allegati
  expect(await cartellaDi(cliente, "convocazione.pdf")).toBe(oggiCartella());
  expect(await cartellaDi(cliente, "Convocazione_ZAHRANI_Fatima%.pdf")).toBe(oggiCartella());
  const { data: nota } = await db.from("client_notes").select("testo, case_id").eq("client_id", cliente).like("testo", "[PEC ricevuta da%").single();
  expect(nota!.case_id).toBe(pratica!.id);
  expect((await db.from("tasks").select("id").eq("client_id", cliente).eq("origine", "pec")).data!.length).toBe(1);

  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await expect(page.getByText("Convocazione ZAHRANI Fatima - cittadinanza")).toBeVisible();
  await expect(page.getByText("assegnata in automatico")).toBeVisible();

  // PEC non riconosciuta: da smistare a mano
  await page.goto("/pec");
  await expect(page.getByText("Comunicazione generica")).toBeVisible();
  await page.getByPlaceholder(/Cerca cliente/).fill("Belmonte");
  await page.getByRole("button", { name: /Belmonte Karim/ }).click();
  await page.getByRole("button", { name: "Assegna" }).click();
  await expect(page.getByText("Nessuna PEC da smistare. 🎉")).toBeVisible();
  const { data: assegnata } = await db.from("pec_messaggi").select("smistamento").eq("client_id", altro).single();
  expect(assegnata!.smistamento).toBe("smistata");
});

test("sollecito: programmato, inviato con conferma, ricevute collegate, si ferma alla risposta", async ({ page }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Omar", cognome: "Haddadi" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Ricongiungimento familiare" }).select("id").single();
  const percorso = `${sede}/${cliente}/nulla-osta.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4 nulla osta"]), { contentType: "application/pdf" });
  await db.from("documents").insert({
    client_id: cliente,
    office_id: sede,
    case_id: pratica!.id,
    nome: "Richiesta nulla osta.pdf",
    storage_path: percorso,
    mime_type: "application/pdf",
  });

  await accedi(page);
  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await page.getByRole("button", { name: "Nuovo sollecito PEC" }).click();
  await page.locator("[name=destinatario]").fill(UFFICIO);
  await expect(page.locator("[name=oggetto]")).toHaveValue("SOLLECITO - HADDADI OMAR - Ricongiungimento familiare");
  await expect(page.locator("[name=intervallo_giorni]")).toHaveValue("21");
  await page.getByLabel("Richiesta nulla osta.pdf").check();
  await page.getByRole("button", { name: "Programma sollecito" }).click();
  await expect(page.getByText(`A ${UFFICIO} · ogni 21 giorni`)).toBeVisible();
  const { data: s } = await db.from("pec_solleciti").select("*").eq("client_id", cliente).single();
  expect(s!.modalita).toBe("conferma");
  expect(s!.office_id).toBe(sede);

  // alla scadenza compare in PEC → Solleciti e parte solo con la conferma
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  await db.from("pec_solleciti").update({ prossimo_invio: oggi }).eq("id", s!.id);
  await page.goto("/pec?vista=solleciti");
  const riga = page.getByRole("listitem").filter({ hasText: "Haddadi Omar" });
  await expect(riga.getByText("da inviare")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await riga.getByRole("button", { name: "Invia ora" }).click();
  await expect(riga.getByText(`Sollecito inviato a ${UFFICIO}`)).toBeVisible();
  const { data: dopo } = await db.from("pec_solleciti").select("invii, prossimo_invio").eq("id", s!.id).single();
  expect(dopo!.invii).toBe(1);
  expect(dopo!.prossimo_invio > oggi).toBe(true);
  const { data: inviata } = await db.from("pec_messaggi").select("allegati, message_id").eq("sollecito_id", s!.id).single();
  expect(JSON.stringify(inviata!.allegati)).toContain("Richiesta nulla osta.pdf");

  // le ricevute arrivano: consegna archiviata tra i documenti della pratica
  await controlla(page);
  await attendi(
    async () => (await db.from("documents").select("id").eq("case_id", pratica!.id).like("nome", "CONSEGNA\\_%").maybeSingle()).data,
    "ricevuta di consegna archiviata",
  );
  // messaggio inviato, accettazione e consegna nella stessa cartella del giorno
  for (const nome of ["SOLLECITO%.pdf", "ACCETTAZIONE\\_SOLLECITO%.pdf", "CONSEGNA\\_SOLLECITO%.pdf"])
    expect(await cartellaDi(cliente, nome), nome).toBe(oggiCartella());
  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await expect(page.getByText("Consegnata", { exact: true })).toBeVisible();
  await expect(page.getByText(/\[PEC inviata a/)).toBeHidden(); // la nota è nel diario, non qui
  // la copia nella cartella «inviate» non crea doppioni
  expect((await db.from("pec_messaggi").select("id").eq("message_id", inviata!.message_id).eq("tipo", "inviata")).data!.length).toBe(1);

  // l'ufficio risponde: il sollecito si ferma e c'è un'attività per verificare
  await inArrivo({ da: UFFICIO, oggetto: "Riscontro HADDADI Omar - ricongiungimento", testo: "Il nulla osta è in lavorazione." });
  await controlla(page);
  const fermo = await attendi(async () => {
    const { data } = await db.from("pec_solleciti").select("attivo, motivo_stop").eq("id", s!.id).single();
    return data && !data.attivo ? data : null;
  }, "sollecito fermato dalla risposta");
  expect(fermo.motivo_stop).toContain("Risposta ricevuta");
  expect((await db.from("tasks").select("id").eq("client_id", cliente).like("titolo", "Risposta alla PEC di sollecito%")).data!.length).toBe(1);
});

test("PEC non consegnata: attività per l'operatore; tag dalla firma delle PEC inviate", async ({ page }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Lina", cognome: "Marouani" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Rinnovo permesso" }).select("id").single();
  const { data: s } = await db
    .from("pec_solleciti")
    .insert({
      client_id: cliente,
      case_id: pratica!.id,
      office_id: sede,
      destinatario: "errore@pec.interno.it",
      oggetto: "SOLLECITO - MAROUANI LINA",
      testo: "Si sollecita.",
      prossimo_invio: "2020-01-01",
    })
    .select("id")
    .single();
  // PEC inviata da Legalmail (fuori dal gestionale) con il tag dello studio nella firma
  await inInviate({ a: UFFICIO, oggetto: "Istanza MAROUANI Lina", testo: "Si trasmette istanza.\n\nStudio IOSTRANIERO - rif. 4821 SS" });

  await accedi(page);
  await page.goto("/pec?vista=solleciti");
  const riga = page.getByRole("listitem").filter({ hasText: "Marouani Lina" });
  page.once("dialog", (d) => d.accept());
  await riga.getByRole("button", { name: "Invia ora" }).click();
  await expect(riga.getByText(/Sollecito inviato/)).toBeVisible();
  await controlla(page);

  await attendi(
    async () => (await db.from("tasks").select("id").eq("client_id", cliente).like("titolo", "PEC non consegnata%").maybeSingle()).data,
    "attività per PEC non consegnata",
  );
  expect(await cartellaDi(cliente, "MANCATA\\_CONSEGNA\\_%.pdf")).toBe(oggiCartella());
  const { data: cli } = await db.from("clients").select("tags").eq("id", cliente).single();
  expect(cli!.tags).toContain("4821ss");
  await page.goto("/pec?vista=inviate");
  await expect(page.getByRole("listitem").filter({ hasText: "SOLLECITO - MAROUANI LINA" }).getByText("Non consegnata")).toBeVisible();
  expect(s).toBeTruthy();
});

test("PEC arrivata prima dell'importazione dei clienti: «Riprova l'abbinamento automatico» la collega", async ({ page }) => {
  await inArrivo({
    da: "protocollo.questura@pec.interno.it",
    oggetto: "Convocazione OUEDRAOGO Salif",
    testo: "Si convoca per il ritiro del permesso di soggiorno.",
  });
  await accedi(page);
  await controlla(page);
  await page.goto("/pec");
  const riga = page.getByRole("listitem").filter({ hasText: "Convocazione OUEDRAOGO Salif" });
  await expect(riga.getByText("Nessun cliente riconosciuto")).toBeVisible();

  // ora il cliente c'è (es. importato da TeamSystem)
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Salif", cognome: "Ouedraogo" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Rinnovo permesso" }).select("id").single();
  await page.getByRole("button", { name: "Riprova l'abbinamento automatico" }).click();
  await expect(page.getByText(/1 assegnate in automatico/)).toBeVisible();
  await expect(page.getByText("Nessuna PEC da smistare. 🎉")).toBeVisible();
  const { data: pec } = await db.from("pec_messaggi").select("client_id, case_id, smistamento").eq("oggetto", "Convocazione OUEDRAOGO Salif").single();
  expect(pec).toEqual({ client_id: cliente, case_id: pratica!.id, smistamento: "automatica" });
  expect(await cartellaDi(cliente, "Convocazione_OUEDRAOGO_Salif%.pdf")).toBe(oggiCartella());
});

test("casella collegata nella sede sbagliata: «Sposta» la porta nella sede dei clienti e riabbina le PEC", async ({ page }) => {
  const sede = await sedeDiProva();
  const { data: altra } = await db.from("offices").insert({ nome: "Sede dei clienti" }).select("id").single();
  const { data: cli } = await db.from("clients").insert({ office_id: altra!.id, nome: "Adel", cognome: "Elserafo" }).select("id").single();
  await inArrivo({ da: "rifugiati@pec.interno.it", oggetto: "SOLLECITO ESITO AUDIZIONE -- ELSERAFO Adel -- CODICE CUI: 073YVKA", testo: "Riscontro." });
  await accedi(page);
  await controlla(page); // la casella è ancora nella «Sede di prova»: il cliente non si trova
  await expect(page.getByRole("listitem").filter({ hasText: "ELSERAFO Adel" }).getByText("Nessun cliente riconosciuto")).toBeVisible();

  await page.goto("/impostazioni");
  await page.locator("#sposta-pec").selectOption(altra!.id);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Sposta", exact: true }).click();
  await expect(page.getByText(/Casella spostata in Sede dei clienti con \d+ PEC: 1 assegnate subito/)).toBeVisible({ timeout: 60_000 });
  const { data: pec } = await db.from("pec_messaggi").select("office_id, client_id").like("oggetto", "%ELSERAFO Adel%").single();
  expect(pec).toEqual({ office_id: altra!.id, client_id: cli!.id });
  const { data: sedi } = await db.from("offices").select("id, pec_indirizzo").in("id", [sede, altra!.id]);
  expect(sedi!.find((s) => s.id === altra!.id)!.pec_indirizzo).toBe(CASELLA);
  expect(sedi!.find((s) => s.id === sede)!.pec_indirizzo).toBeNull();
  expect((await db.from("office_secrets").select("pec_password_cifrata").eq("office_id", altra!.id).single()).data!.pec_password_cifrata).toMatch(/^v1\./);

  // «Controlla ora» della sede centrale continua a leggere la casella anche nella nuova sede
  await controlla(page);
  // pulizia: la casella torna nella sede di prova per le altre prove
  await page.goto(`/impostazioni?sede=${altra!.id}`);
  await page.locator("#sposta-pec").selectOption(sede);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Sposta", exact: true }).click();
  await expect(page.getByText(/Casella spostata in Sede di prova/)).toBeVisible({ timeout: 60_000 });
});

test("la stessa casella non si può collegare a due sedi", async ({ page }) => {
  const { data: altra } = await db.from("offices").insert({ nome: "Seconda sede" }).select("id").single();
  await accedi(page);
  await page.goto(`/impostazioni?sede=${altra!.id}`);
  const pec = page.locator("#pec");
  await pec.locator("[name=pec_indirizzo]").fill(CASELLA);
  await pec.locator("[name=pec_password]").fill("altra-password");
  await pec.getByRole("button", { name: "Salva casella PEC" }).click();
  await expect(pec.getByText(/già collegata alla sede «Sede di prova»/)).toBeVisible();
  expect((await db.from("offices").select("pec_indirizzo").eq("id", altra!.id).single()).data!.pec_indirizzo).toBeNull();
});

test("nomi nell'oggetto: solo parole intere (via ≠ Silvia), e cognome raro anche da solo", async ({ page }) => {
  const sede = await sedeDiProva();
  await db.from("clients").insert({ office_id: sede, nome: "Silvia", cognome: "Valverdi" });
  const chafki = await creaCliente({ nome: "Akram", cognome: "Chafkou" });
  const solo = await creaCliente({ nome: "Yassine", cognome: "Brahimou" });
  await inArrivo({
    da: "archivio@postacert.comune.esempio.it",
    oggetto: "Re: Accesso ai Documenti Amministrativi - AKRAM CHAFKOU - SINISTRO VIA INGANNI VIA VAL BAVONA",
    testo: "",
  });
  await inArrivo({ da: "archivio@postacert.comune.esempio.it", oggetto: "Accesso agli atti - BRAHIMOU", testo: "Si trasmette." });
  await accedi(page);
  await controlla(page);
  const assegnata = async (oggetto: string) => (await db.from("pec_messaggi").select("client_id").like("oggetto", oggetto).single()).data!.client_id;
  expect(await assegnata("%AKRAM CHAFKOU%")).toBe(chafki);
  expect(await assegnata("%BRAHIMOU%")).toBe(solo);
});

test("scrivi PEC partendo da una già inviata per un altro cliente: dati adattati, invio, ricevute", async ({ page }) => {
  const sede = await sedeDiProva();
  const { data: vecchio } = await db
    .from("clients")
    .insert({ office_id: sede, nome: "Mahmoud", cognome: "Solimano", codice_fiscale: "SLMMMD90A01Z336X", tags: ["2770ss"] })
    .select("id")
    .single();
  const { data: nuovo } = await db
    .from("clients")
    .insert({ office_id: sede, nome: "Fatima", cognome: "Zahrana", codice_fiscale: "ZHRFTM91B41Z330Y", tags: ["1520ss"] })
    .select("id")
    .single();
  const { data: pratica } = await db.from("cases").insert({ client_id: nuovo!.id, office_id: sede, tipo: "Protezione internazionale" }).select("id").single();
  await db.from("pec_messaggi").insert({
    office_id: sede,
    direzione: "out",
    tipo: "inviata",
    message_id: "modello-1@pec.test",
    destinatari: ["commissione.milano@pec.interno.it"],
    oggetto: "SOLLECITO ESITO AUDIZIONE -- SOLIMANO Mahmoud",
    testo: "Il sig. Solimano Mahmoud, CF SLMMMD90A01Z336X (rif. 2770 SS), attende l'esito dell'audizione.",
    client_id: vecchio!.id,
    smistamento: "smistata",
  });

  await accedi(page);
  await page.goto(`/clienti/${nuovo!.id}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await page.getByRole("button", { name: "Scrivi PEC" }).click();
  await page.getByRole("tab", { name: "PEC inviate dal gestionale" }).click();
  await page.getByLabel("Cerca tra le PEC inviate").fill("audizione");
  await page
    .getByRole("list", { name: "PEC inviate" })
    .getByRole("button", { name: /SOLLECITO ESITO AUDIZIONE -- SOLIMANO Mahmoud/ })
    .click();
  await expect(page.getByText(/Copiata e adattata a questo cliente \(\d+ sostituzioni\)/)).toBeVisible();
  await expect(page.locator("input[name=oggetto]")).toHaveValue("SOLLECITO ESITO AUDIZIONE -- ZAHRANA Fatima");
  await expect(page.locator("input[name=destinatario]")).toHaveValue("commissione.milano@pec.interno.it");
  await expect(page.locator("textarea[name=testo]")).toHaveValue("Il sig. Zahrana Fatima, CF ZHRFTM91B41Z330Y (rif. 1520SS), attende l'esito dell'audizione.");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Invia PEC" }).click();
  await expect(page.getByRole("button", { name: "Scrivi PEC" })).toBeVisible({ timeout: 30_000 });

  const { data: inviata } = await db.from("pec_messaggi").select("oggetto, case_id, destinatari").eq("client_id", nuovo!.id).eq("tipo", "inviata").single();
  expect(inviata).toEqual({ oggetto: "SOLLECITO ESITO AUDIZIONE -- ZAHRANA Fatima", case_id: pratica!.id, destinatari: ["commissione.milano@pec.interno.it"] });
  expect((await db.from("client_notes").select("testo").eq("client_id", nuovo!.id).like("testo", "[PEC inviata a%").single()).data!.testo).toContain(
    "ZAHRANA Fatima",
  );
  // il messaggio inviato è subito tra i documenti della pratica (cartella «PEC / giorno»), con gli allegati dentro
  const inviataDoc = async () =>
    (await db.from("documents").select("id, mime_type, folder_id").eq("case_id", pratica!.id).eq("nome", "SOLLECITO_ESITO_AUDIZIONE_ZAHRANA_Fatima.pdf"))
      .data ?? [];
  expect(await inviataDoc()).toHaveLength(1);
  expect((await inviataDoc())[0].mime_type).toBe("application/pdf");
  expect(await cartellaDi(nuovo!.id, "SOLLECITO_ESITO_AUDIZIONE_ZAHRANA_Fatima.pdf")).toBe(oggiCartella());
  await controlla(page);
  await attendi(
    async () => (await db.from("documents").select("id").eq("case_id", pratica!.id).like("nome", "CONSEGNA\\_%").maybeSingle()).data,
    "ricevuta di consegna della nuova PEC",
  );
  // la copia della posta inviata letta dalla casella non crea un doppione
  expect(await inviataDoc()).toHaveLength(1);
  // le ricevute in PDF hanno lo stesso nome dell'invio: in «Scrivi PEC» si ritrovano insieme
  await page.goto(`/clienti/${nuovo!.id}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await page.getByRole("button", { name: "Scrivi PEC" }).click();
  const salvate = page.getByRole("list", { name: "PEC salvate" });
  await expect(salvate.getByRole("listitem").first()).toContainText("SOLLECITO_ESITO_AUDIZIONE_ZAHRANA_Fatima.pdf");
  await expect(salvate.getByRole("listitem").first()).toContainText("ricevute: accettazione, consegna");
});

test("scrivi PEC partendo da una PEC salvata nella pratica (.eml) o da un PDF caricato", async ({ page }) => {
  const { costruisciInviata } = await import("../supporto/pec.mjs");
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Ines", cognome: "Modellata" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Cittadinanza" }).select("id").single();
  // PEC inviata in passato, salvata tra i documenti (come quelle importate da TeamSystem)
  const eml = await costruisciInviata({
    da: CASELLA,
    a: "cittadinanza.pref@pec.interno.it",
    oggetto: "ISTANZA SOLLECITO CITTADINANZA -- MODELLATA Ines",
    testo: "Spett.le Prefettura,\nsi sollecita la definizione.\nDistinti saluti",
  });
  const percorso = `${sede}/${cliente}/istanza.eml`;
  await db.storage.from("documenti").upload(percorso, new Uint8Array(eml), { contentType: "message/rfc822" });
  await db.from("documents").insert({
    client_id: cliente,
    office_id: sede,
    case_id: pratica!.id,
    nome: "PEC inviata - ISTANZA SOLLECITO CITTADINANZA.eml",
    storage_path: percorso,
    mime_type: "message/rfc822",
  });

  await accedi(page);
  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await page.getByRole("button", { name: "Scrivi PEC" }).click();
  await page
    .getByRole("list", { name: "PEC salvate" })
    .getByRole("button", { name: /ISTANZA SOLLECITO CITTADINANZA/ })
    .click();
  await expect(page.getByText("Copiata dalla PEC dello stesso cliente.")).toBeVisible();
  await expect(page.locator("input[name=destinatario]")).toHaveValue("cittadinanza.pref@pec.interno.it");
  await expect(page.locator("input[name=oggetto]")).toHaveValue("ISTANZA SOLLECITO CITTADINANZA -- MODELLATA Ines");
  await expect(page.locator("textarea[name=testo]")).toHaveValue(/si sollecita la definizione/);

  // stampa di una PEC in PDF dal computer
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  [
    "Da: studio@pec.test",
    "Inviato: lunedi 7 settembre 2026 10:15",
    "A: questura.ufficioimmigrazione@pec.interno.it",
    "Oggetto: RICHIESTA APPUNTAMENTO RINNOVO PERMESSO",
    "Allegati: passaporto.pdf",
    "Spett.le Questura,",
    "si chiede un appuntamento per il rinnovo del permesso di soggiorno.",
  ].forEach((riga, i) => p.drawText(riga, { x: 40, y: 800 - i * 16, size: 11, font }));
  await page.getByRole("tab", { name: "Carica un PDF" }).click();
  await page.getByLabel("PDF della PEC").setInputFiles({ name: "stampa-pec.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
  await expect(page.getByText(/Copiata dal file: non ho riconosciuto di quale cliente fosse/)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("input[name=destinatario]")).toHaveValue("questura.ufficioimmigrazione@pec.interno.it");
  await expect(page.locator("input[name=oggetto]")).toHaveValue("RICHIESTA APPUNTAMENTO RINNOVO PERMESSO");
  await expect(page.locator("textarea[name=testo]")).toHaveValue(/si chiede un appuntamento per il rinnovo/);

  // PDF della PEC di un altro cliente: il gestionale riconosce di chi era e ne sostituisce i dati; i familiari citati vanno controllati
  await creaCliente({ nome: "Hafsa", cognome: "Hachadina" });
  const altro = await PDFDocument.create();
  const f2 = await altro.embedFont(StandardFonts.Helvetica);
  const p2 = altro.addPage([595, 842]);
  [
    "A: consolato.visti@cert.esteri.it",
    "Oggetto: RICHIESTA APPUNTAMENTO VISTO - Sig.ra HACHADINA Hafsa",
    "Spett.le Consolato,",
    "la Sig.ra Hachadina Hafsa e il marito sig. ABDULMONIM ABKAR ALI chiedono un appuntamento.",
  ].forEach((riga, i) => p2.drawText(riga, { x: 40, y: 800 - i * 16, size: 11, font: f2 }));
  await page.getByLabel("PDF della PEC").setInputFiles({ name: "altro.pdf", mimeType: "application/pdf", buffer: Buffer.from(await altro.save()) });
  await expect(page.getByText(/Il modello era di Hachadina Hafsa/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/altre persone citate \(ABDULMONIM ABKAR ALI\)/)).toBeVisible();
  await expect(page.locator("input[name=oggetto]")).toHaveValue("RICHIESTA APPUNTAMENTO VISTO - Sig.ra MODELLATA Ines");
  await expect(page.locator("textarea[name=testo]")).toHaveValue(/la Sig\.ra Modellata Ines e il marito/);
});

test("PEC salvate in PDF come allo studio: invio riconosciuto dal nome delle ricevute; cliccando una ricevuta si usa l'invio", async ({ page }) => {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Amal", cognome: "Pdfsalvata" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Visto familiare" }).select("id").single();
  const { data: radice } = await db.from("folders").insert({ client_id: cliente, office_id: sede, nome: "PEC" }).select("id").single();
  const { data: giorno } = await db
    .from("folders")
    .insert({ client_id: cliente, office_id: sede, nome: "10DIC26", parent_id: radice!.id })
    .select("id")
    .single();
  const pdf = async (righe: string[]) => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const p = d.addPage([595, 842]);
    righe.forEach((r, i) => p.drawText(r, { x: 30, y: 800 - i * 16, size: 10, font }));
    return Buffer.from(await d.save());
  };
  const salva = async (nome: string, contenuto: Buffer) => {
    const pp = `${sede}/${cliente}/${crypto.randomUUID()}.pdf`;
    await db.storage.from("documenti").upload(pp, new Uint8Array(contenuto), { contentType: "application/pdf" });
    await db
      .from("documents")
      .insert({ client_id: cliente, office_id: sede, case_id: pratica!.id, nome, storage_path: pp, mime_type: "application/pdf", folder_id: giorno!.id });
  };
  await salva(
    "RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_PDFSALVATA.pdf",
    await pdf([
      "Da: studio@pec.test",
      "A: consolato.visti@cert.esteri.it",
      "Oggetto: RICHIESTA APPUNTAMENTO URGENTE PER VISTO FAMILIARE UE - Sig.ra PDFSALVATA",
      "Spett.le Consolato,",
      "si chiede un appuntamento urgente per il visto della Sig.ra Pdfsalvata Amal.",
    ]),
  );
  const ricevuta = (tipo: string) => [
    `Ricevuta di ${tipo}`,
    'Il messaggio "RICHIESTA APPUNTAMENTO URGENTE PER VISTO FAMILIARE UE - Sig.ra PDFSALVATA"',
    'indirizzato a: "consolato.visti@cert.esteri.it" e stato accettato dal sistema.',
  ];
  await salva("ACCETTAZIONE_RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_PDFSAL.pdf", await pdf(ricevuta("accettazione")));
  await salva("CONSEGNA_RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_PDFSALVATA_.pdf", await pdf(ricevuta("avvenuta consegna")));
  await salva(
    "CONSEGNA_SOLLECITO_SENZA_INVIO_SALVATO_PDFSALVATA.pdf",
    await pdf(["Ricevuta di avvenuta consegna", 'Il messaggio "SOLLECITO SENZA INVIO" indirizzato a: "questura@pec.interno.it" e stato consegnato.']),
  );

  await accedi(page);
  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`);
  await page.getByRole("button", { name: "Scrivi PEC" }).click();
  const elenco = page.getByRole("list", { name: "PEC salvate" });
  // l'invio in cima con le sue ricevute; le due ricevute non compaiono da sole; la ricevuta senza invio in fondo
  await expect(elenco.getByRole("listitem").first()).toContainText("PEC inviata");
  await expect(elenco.getByRole("listitem").first()).toContainText("ricevute: accettazione, consegna");
  await expect(elenco.getByText(/^ACCETTAZIONE_RICHIESTA/)).toHaveCount(0);
  await expect(elenco.getByRole("listitem").last()).toContainText("ricevuta (invio non trovato)");
  await elenco.getByRole("listitem").first().getByRole("button").click();
  await expect(page.locator("input[name=destinatario]")).toHaveValue("consolato.visti@cert.esteri.it");
  await expect(page.locator("input[name=oggetto]")).toHaveValue("RICHIESTA APPUNTAMENTO URGENTE PER VISTO FAMILIARE UE - Sig.ra PDFSALVATA");
  await expect(page.locator("textarea[name=testo]")).toHaveValue(/si chiede un appuntamento urgente/);
  // la ricevuta senza invio: oggetto e destinatario, il testo va scritto
  await elenco.getByRole("listitem").last().getByRole("button").click();
  await expect(page.getByText(/È una ricevuta e non ho trovato la PEC inviata/)).toBeVisible();
  await expect(page.locator("input[name=oggetto]")).toHaveValue("SOLLECITO SENZA INVIO");
  await expect(page.locator("input[name=destinatario]")).toHaveValue("questura@pec.interno.it");
});
