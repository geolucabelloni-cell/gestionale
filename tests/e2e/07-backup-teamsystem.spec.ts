import path from "node:path";
import { expect, test } from "@playwright/test";
import { accedi, db } from "../supporto/aiuti";

const ZIP = path.join(__dirname, "..", "fixtures", "backup_teamsystem.zip");

test("backup TeamSystem: lettura dello ZIP, dati, documenti, ripresa senza doppioni", async ({ page }) => {
  await db.from("impostazioni_rete").upsert({ chiave: "importazione_attiva", valore: true });
  await accedi(page);
  await page.goto("/importa");
  await page.waitForLoadState("networkidle");
  await page.setInputFiles("input[type=file][accept^='.zip']", ZIP);
  await expect(page.getByText("Cosa contiene il backup")).toBeVisible();
  const conta = (etichetta: string) => page.locator("div.rounded-lg", { hasText: etichetta }).locator("div").first();
  await expect(conta("Clienti")).toHaveText("2");
  await expect(conta("Pratiche")).toHaveText("2");
  await expect(conta("Note del diario")).toHaveText("3"); // 1 dall'anagrafica + 2 dalle annotazioni della pratica 903
  await expect(conta("Pagamenti")).toHaveText("1");
  await expect(conta("Documenti")).toHaveText("4"); // esclusi: orfano e .exe
  await page.getByText("Non importare le ricevute PEC").click();
  await expect(conta("Documenti")).toHaveText("3");

  await page.getByRole("button", { name: "Importa i dati" }).click();
  await expect(page.getByText(/Fatto: 2 clienti nuovi, 2 pratiche/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Importa i documenti" }).click();
  await expect(page.getByText("Importazione dei documenti completata.")).toBeVisible({ timeout: 60_000 });

  const { data: gashi } = await db.from("clients").select("id, cognome, nome, telefono, tags").eq("codice_esterno", "ts:ardionis gashi").single();
  expect(gashi).toMatchObject({ cognome: "Gashi", nome: "Ardionis", telefono: "393331234567" });
  const { data: note } = await db.from("client_notes").select("numero, data_visita, testo").eq("client_id", gashi!.id).order("numero");
  expect(note!.map((n) => n.data_visita)).toEqual(["2021-01-05", "2022-01-14", "2022-02-20"]);
  expect(note![1].testo).toContain("[Sanatoria 2020] APERTURA PRATICA €800");
  expect(note![2].testo).toContain("31.06.23 riga con data impossibile"); // data impossibile: resta nel testo, non blocca
  const { data: sbagliata } = await db.from("tasks").select("scadenza").eq("titolo", "Data sbagliata in TeamSystem").single();
  expect(sbagliata!.scadenza).toBeNull();
  const { data: docs } = await db.from("documents").select("nome, folder_id, origine").eq("client_id", gashi!.id);
  expect(docs!.map((d) => d.nome)).toEqual(["PASSAPORTO_GASHI.pdf"]);
  const { data: cartella } = await db.from("folders").select("nome, parent_id").eq("id", docs![0].folder_id!).single();
  expect(cartella!.nome).toBe("Pratica 903");
  const { data: aabdou } = await db.from("clients").select("id, cognome, tags").eq("codice_esterno", "ts:aabdou noureddine").single();
  expect(aabdou!.tags).toEqual(["importato"]); // ha un'anagrafica nel backup, anche se vuota
  const { data: pag } = await db.from("payments").select("importo, metodo").eq("client_id", aabdou!.id);
  expect(pag).toEqual([{ importo: 200, metodo: "contanti" }]);
  const { data: app } = await db.from("appointments").select("titolo").eq("client_id", aabdou!.id);
  expect(app!.map((a) => a.titolo)).toEqual(["Appuntamento firma"]);
  const { count: attivita } = await db.from("tasks").select("id", { count: "exact", head: true }).eq("client_id", gashi!.id).eq("origine", "importazione");
  expect(attivita).toBe(1);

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

  // il documento si apre dalla scheda del cliente
  await page.goto(`/clienti/${gashi!.id}?tab=documenti`);
  await page.getByText("TeamSystem", { exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Pratica 903" })).toBeVisible();
});
