import { expect, test } from "@playwright/test";
import { accedi, attendi, creaCliente, db, registroServizi, sedeDiProva, webhookMeta } from "../supporto/aiuti";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await db
    .from("offices")
    .update({ wa_provider: "meta", wa_phone_number_id: "PHONE-TEST" })
    .eq("id", await sedeDiProva());
  await creaCliente({ nome: "Fatou", cognome: "Diop", telefono: "393400000001" });
});

test("webhook Meta: firma e verifica", async ({ baseURL }) => {
  expect((await fetch(baseURL + "/api/whatsapp/webhook", { method: "POST", body: "{}" })).status).toBe(401);
  expect(
    (await fetch(baseURL + "/api/whatsapp/webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=" + "z".repeat(64) }, body: "{}" })).status,
  ).toBe(401);
  const ok = await fetch(baseURL + "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verifica-test&hub.challenge=42");
  expect(await ok.text()).toBe("42");
  expect((await fetch(baseURL + "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42")).status).toBe(403);
});

test("domanda semplice: risposta automatica dell'AI", async ({ baseURL }) => {
  expect((await webhookMeta(baseURL!, "393400000001", "Fatou", { type: "text", text: { body: "Quali sono gli orari?" } })).status).toBe(200);
  const risposta = await attendi(async () => {
    const { data } = await db.from("whatsapp_messages").select("testo, ai_gestito").eq("telefono", "393400000001").eq("direzione", "out").maybeSingle();
    return data;
  }, "risposta automatica inviata");
  expect(risposta.ai_gestito).toBe(true);
  expect((await registroServizi()).some((r) => r.url.endsWith("/messages") && (r.corpo.to as string) === "393400000001")).toBe(true);
});

test("conferme e ringraziamenti: nessuna risposta al cliente", async ({ baseURL }) => {
  const inviatiPrima = (await registroServizi()).filter((r) => r.url.endsWith("/messages") && r.corpo.to === "393400000001").length;
  const aiPrima = (await registroServizi()).filter((r) => r.url.startsWith("/v1/messages")).length;
  for (const t of ["Grazie!", "👍"]) expect((await webhookMeta(baseURL!, "393400000001", "Fatou", { type: "text", text: { body: t } })).status).toBe(200);
  const ricevuto = await attendi(async () => {
    const { data } = await db
      .from("whatsapp_messages")
      .select("ai_categoria")
      .eq("telefono", "393400000001")
      .eq("direzione", "in")
      .eq("testo", "👍")
      .maybeSingle();
    return data?.ai_categoria ? data : null;
  }, "conferma registrata");
  expect(ricevuto.ai_categoria).toBe("saluto_ringraziamento");
  await new Promise((r) => setTimeout(r, 1500));
  const registro = await registroServizi();
  expect(registro.filter((r) => r.url.endsWith("/messages") && r.corpo.to === "393400000001").length).toBe(inviatiPrima); // nessun messaggio inviato
  expect(registro.filter((r) => r.url.startsWith("/v1/messages")).length).toBe(aiPrima); // l'AI non viene nemmeno chiamata
});

test("più messaggi di fila: una sola risposta", async ({ baseURL }) => {
  const prima = (await registroServizi()).filter((r) => r.url.startsWith("/v1/messages")).length;
  for (const t of ["Ciao", "una domanda", "quali sono gli orari?"]) await webhookMeta(baseURL!, "393400000002", "Raffica", { type: "text", text: { body: t } });
  await new Promise((r) => setTimeout(r, 5000));
  const dopo = (await registroServizi()).filter((r) => r.url.startsWith("/v1/messages")).length;
  expect(dopo - prima).toBe(1);
});

test("numero sconosciuto con domanda legale e foto: passa all'operatore, poi anagrafica dalla chat", async ({ page, baseURL }) => {
  await webhookMeta(baseURL!, "393400000003", "Karim Haddad", { type: "text", text: { body: "Posso fare il ricongiungimento con mia moglie?" } });
  await webhookMeta(baseURL!, "393400000003", "Karim Haddad", { type: "image", image: { id: "MEDIA1", mime_type: "image/png" } });
  await attendi(
    async () => (await db.from("whatsapp_messages").select("id").eq("telefono", "393400000003").eq("da_gestire", true).limit(1)).data?.length,
    "chat da gestire",
  );

  await accedi(page);
  await page.goto("/whatsapp");
  await page.getByText("Karim Haddad").first().click();
  await expect(page.getByText("Perché serve un operatore")).toBeVisible();
  await expect(page.locator("textarea")).toHaveValue(/appuntamento/);
  await page.click("button:has-text('Invia')");
  await expect(page.getByText("Messaggio inviato")).toBeVisible();

  await page.click("text=Crea anagrafica");
  await expect(page.locator("input[name=cognome]")).toHaveValue("Haddad");
  await page.click("button:has-text('Salva')");
  await page.waitForURL(/\/clienti\/[0-9a-f-]{36}$/);
  await page.goto(page.url() + "?tab=documenti");
  await expect(page.getByText("da WhatsApp")).toBeVisible();
  // la foto arrivata prima dell'anagrafica viene letta e smistata appena si sa di chi è
  const idCliente = new URL(page.url()).pathname.split("/").pop()!;
  await attendi(
    async () => (await db.from("documents").select("id").eq("client_id", idCliente).eq("ai_tipo_documento", "Passaporto").maybeSingle()).data,
    "foto del numero sconosciuto smistata",
  );
});

test("documento mandato su WhatsApp: cartella giusta, pratica giusta, spuntato nella checklist, nota nel diario", async ({ baseURL }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Samira", cognome: "Smistata", telefono: "393400000077" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Rinnovo permesso" }).select("id").single();
  await db.from("case_checklist").insert([
    { case_id: pratica!.id, office_id: sede, voce: "Contratto di affitto", ordine: 1 },
    { case_id: pratica!.id, office_id: sede, voce: "Passaporto in corso di validità", ordine: 2 },
  ]);
  await webhookMeta(baseURL!, "393400000077", "Samira", { type: "image", image: { id: "MEDIA1", mime_type: "image/png", caption: "ecco il passaporto" } });
  const doc = await attendi(
    async () => (await db.from("documents").select("id, case_id, nome, folders(nome)").eq("client_id", cliente).not("case_id", "is", null).maybeSingle()).data,
    "documento smistato nella pratica",
  );
  expect(doc.case_id).toBe(pratica!.id);
  expect((doc.folders as unknown as { nome: string }).nome).toBe("Documenti di identità");
  expect(doc.nome).toBe("Passaporto cliente.png");
  const { data: voci } = await db.from("case_checklist").select("voce, fatto, document_id").eq("case_id", pratica!.id).order("ordine");
  expect(voci).toEqual([
    { voce: "Contratto di affitto", fatto: false, document_id: null },
    { voce: "Passaporto in corso di validità", fatto: true, document_id: doc.id },
  ]);
  const { data: nota } = await db
    .from("client_notes")
    .select("testo, case_id")
    .eq("client_id", cliente)
    .like("testo", "[Documento ricevuto su WhatsApp]%")
    .single();
  expect(nota!.case_id).toBe(pratica!.id);
  expect(nota!.testo).toContain("Spuntato nella checklist: «Passaporto in corso di validità»");

  // foto che non è un documento: resta nella cartella WhatsApp, da controllare
  await webhookMeta(baseURL!, "393400000077", "Samira", { type: "image", image: { id: "MEDIA1", mime_type: "image/png", caption: "un selfie" } });
  const dubbio = await attendi(
    async () =>
      (await db.from("documents").select("ai_riepilogo, case_id, folders(nome)").eq("client_id", cliente).like("ai_riepilogo", "Da controllare%").maybeSingle())
        .data,
    "foto da controllare",
  );
  expect((dubbio.folders as unknown as { nome: string }).nome).toBe("WhatsApp");
  expect(dubbio.case_id).toBeNull();
});

test("chat riconosciuta dal tag nel nome del contatto o dagli altri telefoni, anche con un numero diverso dall'anagrafica", async ({ page, baseURL }) => {
  const sede = await sedeDiProva();
  const nuovoCliente = async (nome: string, cognome: string, extra: Record<string, unknown>) =>
    (
      await db
        .from("clients")
        .insert({ office_id: sede, nome, cognome, ...extra })
        .select("id")
        .single()
    ).data!.id as string;
  // in anagrafica c'è un altro numero, ma il nome del contatto ha il tag dello studio
  const aboelnaga = await nuovoCliente("Yahia", "Aboelnaga", { telefono: "393270000001", tags: ["2438ss"] });
  await webhookMeta(baseURL!, "393279714373", "2438ss /ABOELNAGA YAHIA MOHAMED ABOELNAGA/PROT SPEC", { type: "text", text: { body: "مش بتردي ليه" } });
  const msg = await attendi(
    async () => (await db.from("whatsapp_messages").select("client_id").eq("telefono", "393279714373").maybeSingle()).data,
    "messaggio registrato",
  );
  expect(msg.client_id).toBe(aboelnaga);
  // tag di una famiglia: decide il cognome nel nome del contatto
  await nuovoCliente("Karim", "Ben Ali", { tags: ["3333ss"] });
  const sara = await nuovoCliente("Sara", "Benna", { tags: ["3333ss"] });
  await webhookMeta(baseURL!, "393279714374", "3333ss BENNA Sara", { type: "text", text: { body: "Buongiorno" } });
  await expect
    .poll(async () => (await db.from("whatsapp_messages").select("client_id").eq("telefono", "393279714374").maybeSingle()).data?.client_id)
    .toBe(sara);
  // secondo numero scritto nelle note (dall'importazione di TeamSystem)
  const note = await nuovoCliente("Ines", "Altronumero", { telefono: "393270000002", note_generali: "Altri telefoni (da TeamSystem): +393279714375" });
  await webhookMeta(baseURL!, "393279714375", "Ines", { type: "text", text: { body: "Ciao" } });
  await expect
    .poll(async () => (await db.from("whatsapp_messages").select("client_id").eq("telefono", "393279714375").maybeSingle()).data?.client_id)
    .toBe(note);

  // chat arrivata prima che il cliente avesse il tag: si collega da sola al giro successivo
  await db
    .from("whatsapp_messages")
    .insert({ office_id: sede, telefono: "393279714376", direzione: "in", testo: "Salve", nome_profilo: "4444ss Tardivo", wa_message_id: "tardivo-1" });
  const tardivo = await nuovoCliente("Marco", "Tardivo", { tags: ["4444ss"] });
  await accedi(page);
  await page.goto("/whatsapp?filtro=tutte");
  await expect
    .poll(async () => (await db.from("whatsapp_messages").select("client_id").eq("wa_message_id", "tardivo-1").single()).data!.client_id)
    .toBe(tardivo);

  // la chat mostra il cliente, non «Crea anagrafica»
  await page.goto(`/whatsapp/393279714373?sede=${sede}`);
  await expect(page.getByText(/Aboelnaga Yahia/).first()).toBeVisible();
  await expect(page.getByText("2438SS").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Scheda cliente" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Crea anagrafica" })).toHaveCount(0);
});

test("Callbell: webhook con codice segreto, risposta AI tramite Callbell", async ({ page }) => {
  await accedi(page);
  await page.goto("/impostazioni");
  await page.check("input[value=callbell]");
  await page.fill("input[name=callbell_api_token]", "token-callbell-test");
  await page.click("button:has-text('Salva impostazioni')");
  await expect(page.getByText("Impostazioni salvate")).toBeVisible();
  await page.reload();
  const url = (await page.locator("code.select-all").innerText()).trim();
  expect(url).toContain("/api/callbell/webhook/");

  const invia = (corpo: unknown, u = url) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
  expect((await invia({}, url.replace(/token=.*/, "token=sbagliato"))).status).toBe(401);
  expect((await invia({}, url.replace(/\?token=.*/, ""))).status).toBe(401);
  await invia({
    event: "message_created",
    payload: {
      uuid: "cb-1",
      text: "Gli orari di sabato?",
      status: "received",
      from: "+393400000001",
      contact: { name: "Fatou", phoneNumber: "+393400000001" },
    },
  });
  await attendi(
    async () => (await registroServizi()).find((r) => r.url === "/cb/v1/messages/send" && r.corpo.to === "+393400000001"),
    "risposta inviata tramite Callbell",
  );

  // messaggio scritto dall'operatore nell'app Callbell: registrato nello storico
  await invia({
    event: "message_created",
    payload: {
      uuid: "cb-out-op",
      text: "Ti aspettiamo",
      status: "sent",
      from: "+390200000000",
      to: "+393400000001",
      contact: { phoneNumber: "+393400000001" },
    },
  });
  await invia({ event: "message_status_updated", payload: { uuid: "cb-out-op", status: "read" } });
  const msg = await attendi(
    async () => (await db.from("whatsapp_messages").select("direzione, stato_invio").eq("wa_message_id", "cb-out-op").maybeSingle()).data,
    "messaggio operatore registrato",
  );
  expect(msg).toEqual({ direzione: "out", stato_invio: "read" });
});

test("Callbell: messaggi che il webhook non ha consegnato vengono recuperati, senza risposta automatica fuori tempo", async ({ page }) => {
  // la sede è già collegata a Callbell (prova precedente)
  const prima = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const dopo = new Date(Date.now() - 2 * 3_600_000).toISOString();
  await fetch("http://127.0.0.1:4010/__callbell/conversazione", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contatto: { uuid: "cb-contatto-perso", name: "Ousmane", phoneNumber: "+39 340 000 0055" },
      messaggi: [
        { uuid: "cb-perso-1", text: "Buongiorno, è pronto il permesso?", status: "received", createdAt: prima, from: "393400000055", to: "390200000000" },
        { createdAt: prima, status: "note", text: "Conversazione assegnata", from: "x", to: "x" },
        { uuid: "cb-perso-2", text: "Grazie", status: "received", createdAt: dopo, from: "393400000055", to: "390200000000" },
      ],
    }),
  });
  const inviatiPrima = (await registroServizi()).filter((r) => r.url === "/cb/v1/messages/send").length;
  await accedi(page);
  await page.goto("/whatsapp");
  const recuperato = await attendi(
    async () => (await db.from("whatsapp_messages").select("created_at, da_gestire, ai_motivo").eq("wa_message_id", "cb-perso-1").maybeSingle()).data,
    "messaggio recuperato da Callbell",
  );
  // con l'ora in cui il cliente l'ha scritto, da gestire da un operatore
  expect(Date.parse(recuperato.created_at)).toBe(Date.parse(prima));
  await expect
    .poll(async () => (await db.from("whatsapp_messages").select("da_gestire").eq("wa_message_id", "cb-perso-1").single()).data!.da_gestire)
    .toBe(true);
  await attendi(
    async () => (await db.from("whatsapp_messages").select("id").eq("wa_message_id", "cb-perso-2").maybeSingle()).data,
    "secondo messaggio recuperato",
  );
  // nessuna risposta automatica a messaggi vecchi, nessun doppione al giro successivo
  await page.reload();
  await page.waitForTimeout(2000);
  expect((await registroServizi()).filter((r) => r.url === "/cb/v1/messages/send").length).toBe(inviatiPrima);
  expect((await db.from("whatsapp_messages").select("id").like("wa_message_id", "cb-perso-%")).data).toHaveLength(2);
  // la conversazione aperta si aggiorna da sola: un nuovo messaggio compare senza ricaricare la pagina
  await page.goto(`/whatsapp/393400000055?sede=${await sedeDiProva()}`);
  await expect(page.getByText("è pronto il permesso?")).toBeVisible();
  const url = (
    await db
      .from("office_secrets")
      .select("callbell_webhook_token")
      .eq("office_id", await sedeDiProva())
      .single()
  ).data!.callbell_webhook_token;
  await fetch(`${new URL(page.url()).origin}/api/callbell/webhook/${await sedeDiProva()}?token=${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      event: "message_created",
      payload: {
        uuid: "cb-nuovo-live",
        text: "Arrivo alle 15",
        status: "received",
        from: "+393400000055",
        contact: { name: "Ousmane", phoneNumber: "+393400000055" },
      },
    }),
  });
  await expect(page.getByText("Arrivo alle 15")).toBeVisible({ timeout: 35_000 });
});

test("ricerca tra le chat: per tag del cliente, per numero e per nome del contatto", async ({ page }) => {
  await accedi(page);
  const cerca = async (testo: string) => {
    await page.goto("/whatsapp");
    await page.getByLabel("Cerca tra le chat").fill(testo);
    await page.getByRole("button", { name: "Cerca" }).click();
    await page.waitForURL(/q=/);
  };
  // come il nome del contatto in Callbell: tag dello studio e pratiche aperte accanto al nome
  const { data: abo } = await db.from("clients").select("id, office_id").contains("tags", ["2438ss"]).single();
  await db.from("cases").insert({ client_id: abo!.id, office_id: abo!.office_id, tipo: "Protezione speciale" });
  await cerca("2438ss");
  await expect(page.getByRole("link", { name: /Aboelnaga Yahia/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Aboelnaga Yahia/ })).toContainText("2438SS");
  await expect(page.getByRole("link", { name: /Aboelnaga Yahia/ })).toContainText("Protezione speciale");
  await page.getByRole("link", { name: /Aboelnaga Yahia/ }).click();
  await expect(page.getByText("Protezione speciale")).toBeVisible();
  await cerca("971 4373");
  await expect(page.getByRole("link", { name: /Aboelnaga Yahia/ })).toBeVisible();
  await cerca("Tardivo");
  await expect(page.getByRole("link", { name: /Tardivo Marco/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Aboelnaga/ })).toHaveCount(0);
  await cerca("nessunoconquestonome");
  await expect(page.getByText("Nessuna chat trovata per «nessunoconquestonome».")).toBeVisible();
});
