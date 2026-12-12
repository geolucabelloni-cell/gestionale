import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { accedi, db } from "../supporto/aiuti";

/** Backup TeamSystem di prova (dati inventati) con preventivi e acconti scritti nelle note, come allo studio. */
function backup() {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const annotazioni = [
    [
      "PROT. SPECIALE 1500",
      "ACC 500 12.03.23 contanti",
      "ACCONTO 300 (15/04/2023) bonifico",
      "RICORSO 800",
      "ACC 200 01.06.23 POS",
      "Operatore Uno 12.03.2023 10:22:11",
    ].join("\n"),
    ["inoltrata pec commissione, ACC 100 bonifico", "Operatore Due 20.04.2023 09:00:00"].join("\n"),
    ["12/03/23 ACC 500 versato in studio", "SALDO 900 contanti", "pagato bollettino 70,46", "Operatore Due 05.07.2023 09:00:00"].join("\n"),
  ].join("\n------------------------------\n");
  const pratiche = [
    `"Codice pratica";Clienti;"Data apertura";Valore(€);Tipologia;Stato;Oggetto;Annotazioni`,
    `7001;"KHALIL SAMIRA";12/03/2023;999.00;Immigrazione;Aperta;"Protezione speciale";${q(annotazioni)}`,
  ].join("\r\n");
  const file: Record<string, Uint8Array> = {
    "1/dati/Anagrafiche.csv": strToU8(`Nome;"Data di nascita";"Codice fiscale";Cellulare(1);Annotazioni\r\n"KHALIL SAMIRA";01/01/1991;;"333 7654321";\r\n`),
    "1/dati/Pratiche.csv": strToU8(pratiche),
    "1/dati/Documenti.csv": strToU8(`"Codice documento";"Codice pratica";Clienti;Controparti;Data;Titolo;"Nome documento";"Contenuto documento on line"\r\n`),
    "1/dati/Impegni.csv": strToU8(
      `Importante;"Codice pratica";Clienti;Controparti;Oggetto;Data;Ora;"Avvisa il";Durata;Impegno;Intestatari;Annotazioni;Stato\r\n`,
    ),
    "1/dati/Movimenti.csv": strToU8(`"Codice pratica";Clienti;Controparti;Descrizione;Data;"Importo pagamento(€)";"Modo pagamento";Tipologia;Stato\r\n`),
    "1/documenti/": new Uint8Array(),
  };
  return Buffer.from(zipSync(file));
}

test("pagamenti dalle note di TeamSystem: anteprima, «da verificare», salvataggio senza ricevuta, compenso dal preventivo", async ({ page }) => {
  await db.from("impostazioni_rete").upsert({ chiave: "importazione_attiva", valore: true });
  await accedi(page);
  await page.goto("/importa");
  await page.waitForLoadState("networkidle");
  await page.setInputFiles("input[type=file][accept^='.zip']", { name: "backup.zip", mimeType: "application/zip", buffer: backup() });
  await expect(page.getByText("Cosa contiene il backup")).toBeVisible();
  await page.getByRole("button", { name: "Importa i dati" }).click();
  await expect(page.getByText(/Fatto: 1 clienti nuovi, 1 pratiche/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Analizza le note" }).click();
  const conta = (etichetta: string) =>
    page
      .locator("div.rounded-lg.bg-slate-50", { has: page.getByText(etichetta, { exact: true }) })
      .locator("div")
      .first();
  await expect(conta("Pagamenti da salvare")).toHaveText("4");
  await expect(conta("…di cui dal diario, dentro il preventivo")).toHaveText("1"); // ACC 100: 500 + 300 + 100 sta nel preventivo di 1500
  await expect(conta("Con ricorso o penale")).toHaveText("1");
  await expect(conta("Doppioni nel diario (ignorati)")).toHaveText("1"); // «12/03/23 ACC 500» è già in cima
  await expect(page.getByText(/1 righe «pagato» riguardano bollettini/)).toBeVisible();
  // il saldo scritto più avanti supererebbe il preventivo (900 + 900 > 1500): il gestionale decide (salvato) e lo elenca, modificabile
  await page.getByText(/Casi dubbi decisi in automatico: 1 salvati, 0 scartati/).click();
  const scelta = page.getByRole("checkbox", { name: /900,00.*SALDO 900 contanti.*oltre il preventivo/ });
  await expect(scelta).toBeChecked();
  await page.getByRole("button", { name: /Salva i pagamenti \(5\)/ }).click();
  await expect(page.getByText(/Fatto: 5 pagamenti nuovi, 1 compensi aggiornati/)).toBeVisible({ timeout: 30_000 });

  const { data: pratica } = await db.from("cases").select("id, client_id, compenso").eq("codice_esterno", "ts:7001").single();
  expect(Number(pratica!.compenso)).toBe(2300); // 1500 + ricorso 800 (il «Valore» 999 di TeamSystem non conta)
  const { data: pag } = await db.from("payments").select("importo, data, metodo, numero_ricevuta, descrizione").eq("case_id", pratica!.id).order("data");
  expect(pag!.map((p) => [Number(p.importo), p.data, p.metodo, p.numero_ricevuta])).toEqual([
    [500, "2023-03-12", "contanti", null],
    [300, "2023-04-15", "bonifico", null],
    [100, "2023-04-20", "bonifico", null],
    [200, "2023-06-01", "pos", null],
    [900, "2023-07-05", "contanti", null],
  ]);
  expect(pag![3].descrizione).toContain("Acconto – Ricorso");

  // ripetere non crea doppioni
  await page.getByRole("button", { name: /Salva i pagamenti/ }).click();
  await expect(page.getByText(/Fatto: 0 pagamenti nuovi/)).toBeVisible({ timeout: 30_000 });

  // nella pratica: pagamenti storici senza ricevuta, correggibili ed eliminabili; le ricevute nuove partono dal numero giusto
  await page.goto(`/clienti/${pratica!.client_id}?tab=pratiche&pratica=${pratica!.id}&sez=pagamenti`);
  await expect(page.getByText("storico").first()).toBeVisible();
  const rigaSaldo = page.getByRole("row").filter({ hasText: "SALDO 900" });
  await rigaSaldo.getByRole("button", { name: "Correggi il pagamento storico" }).click();
  await page.getByLabel("Importo").fill("850");
  await page.getByRole("button", { name: "Salva", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "SALDO 900" }).getByText("850,00")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("row").filter({ hasText: "ACC 100 bonifico" }).getByRole("button", { name: "Elimina il pagamento storico" }).click();
  await expect(page.getByRole("row").filter({ hasText: "ACC 100 bonifico" })).toHaveCount(0);
  const { data: dopo } = await db.from("payments").select("importo").eq("case_id", pratica!.id).order("data");
  expect(dopo!.map((p) => Number(p.importo))).toEqual([500, 300, 200, 850]);
  expect((await db.from("audit_log").select("azione").in("azione", ["modifica_pagamento_storico", "elimina_pagamento_storico"])).data!.length).toBe(2);
  const { data: nuovo } = await db
    .from("payments")
    .insert({ client_id: pratica!.client_id, office_id: "00000000-0000-0000-0000-000000000000", importo: 100, anno: 0, numero_ricevuta: 0, data: "2023-08-01" })
    .select("numero_ricevuta")
    .single();
  expect(nuovo!.numero_ricevuta).toBe(1); // nessun numero consumato dai pagamenti storici del 2023
});
