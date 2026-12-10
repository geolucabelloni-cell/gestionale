import path from "node:path";
import { expect, test } from "@playwright/test";
import { accedi, db } from "../supporto/aiuti";

const ZIP = path.join(__dirname, "..", "fixtures", "backup_teamsystem.zip");
const EXPORT = path.join(__dirname, "..", "fixtures", "export_anagrafiche.csv");
const TAG = path.join(__dirname, "..", "fixtures", "tag_teamsystem.csv");

test("backup TeamSystem: lettura dello ZIP, dati, documenti, ripresa senza doppioni", async ({ page }) => {
  await db.from("impostazioni_rete").upsert({ chiave: "importazione_attiva", valore: true });
  await accedi(page);
  await page.goto("/importa");
  await page.waitForLoadState("networkidle");
  await page.setInputFiles("input[type=file][accept^='.zip']", ZIP);
  await expect(page.getByText("Cosa contiene il backup")).toBeVisible();
  await page.locator("input[type=file][accept='.csv,text/csv']").first().setInputFiles(EXPORT);
  await expect(page.getByText(/2 anagrafiche/)).toBeVisible();
  await page.locator("input[type=file][accept='.csv,text/csv']").nth(1).setInputFiles(TAG);
  await expect(page.getByText("tag_teamsystem.csv: 2 anagrafiche con tag")).toBeVisible();
  await expect(page.getByText(/File dei tag: 1 anagrafiche abbinate \(1 per codice/).first()).toBeVisible();
  await expect(page.getByText("1 anagrafiche con tag non assegnati")).toBeVisible();
  const conta = (etichetta: string) =>
    page
      .locator("div.rounded-lg.p-3", { has: page.getByText(etichetta, { exact: true }) })
      .locator("div")
      .first();
  await expect(conta("Clienti")).toHaveText("3"); // + «Nuova Persona» presente solo nel file anagrafiche
  await expect(conta("Pratiche")).toHaveText("3");
  await expect(conta("Note del diario")).toHaveText("4"); // + la nota presente solo nel file anagrafiche // 1 dall'anagrafica + 2 dalle annotazioni della pratica 903
  await expect(conta("Pagamenti")).toHaveText("1");
  await expect(conta("Documenti")).toHaveText("4"); // esclusi: orfano e .exe
  // «GASCI ARDIONIS» (refuso) va verificato: l'AI propone Gashi Ardionis
  await expect(page.getByText("Abbinamenti da verificare (1)")).toBeVisible();
  await page.getByRole("button", { name: "Fatti aiutare dall'AI" }).click();
  await expect(page.getByText("Proposte dell'AI applicate")).toBeVisible();
  await expect(page.getByLabel("Abbina GASCI ARDIONIS")).toHaveValue("ardionis gashi");
  await page.getByText("Non importare le ricevute PEC").click();
  await expect(conta("Documenti")).toHaveText("3");

  await page.getByRole("button", { name: "Importa i dati" }).click();
  await expect(page.getByText(/Fatto: 3 clienti nuovi, 3 pratiche/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Importa i documenti" }).click();
  await expect(page.getByText("Importazione dei documenti completata.")).toBeVisible({ timeout: 60_000 });

  const { data: gashi } = await db
    .from("clients")
    .select("id, cognome, nome, telefono, tags, sesso, passaporto_numero, note_generali")
    .eq("codice_esterno", "ts:ardionis gashi")
    .single();
  expect(gashi).toMatchObject({ cognome: "Gashi", nome: "Ardionis", telefono: "393331234567", sesso: "M", passaporto_numero: "AB999" });
  expect(gashi!.note_generali).toContain("Codice anagrafica TeamSystem: 3004");
  expect(gashi!.tags).toEqual(expect.arrayContaining(["importato", "2770ss", "SANATORIA"])); // dal file dei tag
  expect(gashi!.tags).not.toContain("3331234567"); // i telefoni non diventano etichette
  expect(gashi!.note_generali).toContain("Altri telefoni (da TeamSystem): +393339998888");
  const { data: p905 } = await db.from("cases").select("client_id, stato, descrizione").eq("codice_esterno", "ts:905").single();
  expect(p905!.client_id).toBe(gashi!.id); // abbinata grazie alla verifica
  expect(p905!.stato).toBe("archiviata");
  expect(p905!.descrizione).toContain("Stato TeamSystem: SOLO CONSULENZA");
  const { data: note } = await db.from("client_notes").select("numero, data_visita, testo").eq("client_id", gashi!.id).order("numero");
  expect(note!.map((n) => n.data_visita)).toEqual(["2021-01-05", "2022-01-14", "2022-02-20"]);
  expect(note![1].testo).toContain("[Sanatoria 2020] APERTURA PRATICA €800");
  expect(note![2].testo).toContain("31.06.23 riga con data impossibile"); // data impossibile: resta nel testo, non blocca
  const { data: sbagliata } = await db.from("tasks").select("scadenza").eq("titolo", "Data sbagliata in TeamSystem").single();
  expect(sbagliata!.scadenza).toBeNull();
  const { data: docs } = await db.from("documents").select("nome, folder_id, origine").eq("client_id", gashi!.id);
  expect(docs!.map((d) => d.nome)).toEqual(["PASSAPORTO_GASHI.pdf"]);
  const { data: cartella } = await db.from("folders").select("nome, parent_id").eq("id", docs![0].folder_id!).single();
  expect(cartella).toEqual({ nome: "Documenti di identità", parent_id: null }); // smistato dal nome del file
  const { data: aabdou } = await db.from("clients").select("id, cognome, tags").eq("codice_esterno", "ts:aabdou noureddine").single();
  expect(aabdou!.tags).toEqual(["importato"]); // ha un'anagrafica nel backup, anche se vuota
  const { data: docAabdou } = await db.from("documents").select("nome, folders(nome)").eq("client_id", aabdou!.id).order("nome");
  expect(docAabdou!.map((d) => [d.nome, (d.folders as unknown as { nome: string } | null)?.nome])).toEqual([
    ["CONTRATTO.pdf", "Lavoro e reddito"], // dal titolo «Contratto di lavoro»
    ["senza_elenco.jpg", "Famiglia"], // nome poco chiaro: deciso dall'AI
  ]);
  const { data: pag } = await db.from("payments").select("importo, metodo").eq("client_id", aabdou!.id);
  expect(pag).toEqual([{ importo: 200, metodo: "contanti" }]);
  const { data: app } = await db.from("appointments").select("titolo").eq("client_id", aabdou!.id);
  expect(app!.map((a) => a.titolo)).toEqual(["Appuntamento firma"]);
  const { count: attivita } = await db.from("tasks").select("id", { count: "exact", head: true }).eq("client_id", gashi!.id).eq("origine", "importazione");
  expect(attivita).toBe(2);
  // l'attività con data passata e mai chiusa arriva già fatta (non gonfia il numero delle scadute); quella futura resta da fare
  const { data: att } = await db.from("tasks").select("titolo, stato").eq("client_id", gashi!.id).eq("origine", "importazione").order("scadenza");
  expect(att!.map((t) => [t.titolo, t.stato])).toEqual([
    ["Vecchio adempimento mai chiuso", "fatto"],
    ["Inserire Carta identità", "da_fare"],
  ]);

  // ripetere l'importazione non crea doppioni
  await page.getByRole("button", { name: "Ripeti l'importazione dei dati" }).click();
  await expect(page.getByText(/Fatto: 0 clienti nuovi/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Riprendi / riprova" }).click();
  await expect(page.getByText("Importazione dei documenti completata.")).toBeVisible({ timeout: 30_000 });
  const { count: noteDopo } = await db.from("client_notes").select("id", { count: "exact", head: true }).eq("client_id", gashi!.id);
  expect(noteDopo).toBe(3);
  const { count: docDopo } = await db.from("documents").select("id", { count: "exact", head: true }).eq("origine", "teamsystem");
  expect(docDopo).toBe(3);
  const { count: pagDopo } = await db.from("payments").select("id", { count: "exact", head: true }).eq("client_id", aabdou!.id);
  expect(pagDopo).toBe(1);

  // dati letti dal passaporto con l'AI e applicati dopo l'approvazione
  await page.getByRole("button", { name: "Leggi i documenti" }).click();
  await expect(page.getByText(/Letti 1 di 1/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("cell", { name: "Scadenza passaporto" })).toBeVisible();
  await page.getByRole("button", { name: "Applica i dati selezionati" }).click();
  await expect(page.getByText("Anagrafiche aggiornate: 1.")).toBeVisible();
  const { data: dopoPassaporto } = await db.from("clients").select("passaporto_numero, passaporto_scadenza, cittadinanza").eq("id", gashi!.id).single();
  expect(dopoPassaporto).toEqual({ passaporto_numero: "AB999", passaporto_scadenza: "2030-05-01", cittadinanza: "Marocco" }); // il numero esistente non viene sovrascritto

  // riassunti per i clienti con un diario
  await page.getByRole("button", { name: "Prepara i riassunti" }).click();
  await expect(page.getByText(/^2 di 2$/)).toBeVisible({ timeout: 30_000 });
  const { data: riass } = await db.from("clients").select("ai_riassunto").eq("id", gashi!.id).single();
  expect(riass!.ai_riassunto).toContain("Riepilogo di prova");
});
