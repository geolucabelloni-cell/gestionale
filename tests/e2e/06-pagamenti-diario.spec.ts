import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db } from "../supporto/aiuti";

test.describe.configure({ mode: "serial" });
let clientId = "";

test.beforeAll(async () => {
  clientId = await creaCliente({ nome: "Sara", cognome: "Haile" });
  await db.from("cases").insert({ client_id: clientId, office_id: "00000000-0000-0000-0000-000000000000", tipo: "Ricongiungimento familiare" });
});

test("pagamenti: compenso, acconto, saldo, ricevuta e annullamento", async ({ page }) => {
  await accedi(page);
  await page.goto(`/clienti/${clientId}?tab=pagamenti`);
  await page.getByLabel("Compenso €").fill("400");
  await page.getByRole("button", { name: "Salva compenso" }).click();
  await expect(page.locator(".card", { hasText: "Da incassare" }).filter({ hasText: /400,00\s€/ }).first()).toBeVisible();

  // acconto
  await page.getByRole("button", { name: "Registra incasso" }).click();
  await page.fill("#importo", "150,50");
  await page.selectOption("#metodo", "pos");
  await page.selectOption("#case_id", { label: "Ricongiungimento familiare" });
  await page.fill("#descrizione", "Acconto");
  await page.click("button:has-text('Registra e prepara ricevuta')");
  await expect(page.getByText(/ricevuta n\. 1\/\d{4}/)).toBeVisible();
  const href = await page.getByRole("link", { name: "Apri la ricevuta" }).getAttribute("href");
  const pdf = await page.request.get(href!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await page.getByRole("button", { name: "Chiudi" }).click();
  await expect(page.getByText(/mancano 249,50\s€/)).toBeVisible();

  // importo non valido: errore e dati conservati
  await page.getByRole("button", { name: "Registra incasso" }).click();
  await page.fill("#importo", "abc");
  await page.click("button:has-text('Registra e prepara ricevuta')");
  await expect(page.getByText("Scrivi un importo valido")).toBeVisible();
  await page.getByRole("button", { name: "Annulla", exact: true }).click();

  // saldo del residuo
  await page.getByRole("button", { name: "Incassa il residuo" }).click();
  await expect(page.locator("#importo")).toHaveValue("249,5");
  await page.click("button:has-text('Registra e prepara ricevuta')");
  await expect(page.getByText(/ricevuta n\. 2\/\d{4}/)).toBeVisible();
  await page.getByRole("button", { name: "Chiudi" }).click();
  await expect(page.getByText("· saldata")).toBeVisible();

  // annullamento (titolare/sede centrale)
  page.once("dialog", (d) => d.accept("Importo errato"));
  await page.getByRole("button", { name: "Annulla incasso" }).first().click();
  await expect(page.getByText("Annullato: Importo errato")).toBeVisible();
  await expect(page.getByText(/mancano/)).toBeVisible();

  // intestazione della scheda cliente
  await expect(page.getByRole("link", { name: /Da incassare/ })).toBeVisible();

  const { data } = await db.from("payments").select("numero_ricevuta, annullato").eq("client_id", clientId).order("numero_ricevuta");
  expect(data).toEqual([
    { numero_ricevuta: 1, annullato: false },
    { numero_ricevuta: 2, annullato: true },
  ]);
});

test("diario: riassunto salvato e avviso di note nuove", async ({ page }) => {
  await accedi(page);
  await page.goto(`/clienti/${clientId}`);
  await page.fill("textarea[name=testo]", "Prima visita: consegnati i documenti per il ricongiungimento.");
  await page.click("button:has-text('Aggiungi al diario')");
  await expect(page.getByText("Prima visita: consegnati i documenti")).toBeVisible();
  await page.getByRole("button", { name: "Ignora" }).click();

  await page.getByRole("button", { name: "Crea riassunto" }).click();
  await expect(page.getByText("Riepilogo di prova.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Riepilogo di prova.")).toBeVisible(); // salvato, non rigenerato

  await page.fill("textarea[name=testo]", "Seconda visita.");
  await page.click("button:has-text('Aggiungi al diario')");
  await expect(page.getByText("1 nota nuova da includere")).toBeVisible();
  await page.getByRole("button", { name: "Aggiorna riassunto" }).click();
  await expect(page.getByText("1 nota nuova da includere")).toBeHidden();
});
