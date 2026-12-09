import path from "node:path";
import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

const DOC = path.join(__dirname, "..", "fixtures", "documento.png");

test("scheda per pratica: diario, documenti e note separati per pratica, con «Generale»", async ({ page }) => {
  const id = await creaCliente({ nome: "Yusuf", cognome: "Pratiche" });
  const office_id = await sedeDiProva();
  const { data: a } = await db.from("cases").insert({ office_id, client_id: id, tipo: "Protezione speciale", data_apertura: "2026-01-10" }).select("id").single();
  const { data: b } = await db.from("cases").insert({ office_id, client_id: id, tipo: "Cittadinanza italiana", data_apertura: "2026-02-10" }).select("id").single();
  await db.from("client_notes").insert({ office_id, client_id: id, numero: 0, data_visita: "2026-12-01", testo: "Telefonata generica: chiede informazioni." });

  await accedi(page);
  await page.goto(`/clienti/${id}`);
  // si apre dove si è lavorato l'ultima volta: la nota generale
  await expect(page.getByText("Telefonata generica: chiede informazioni.")).toBeVisible();
  const praticaA = page.getByRole("region", { name: "Pratica Protezione speciale" });
  const praticaB = page.getByRole("region", { name: "Pratica Cittadinanza italiana" });

  // nota scritta dentro la pratica A
  await praticaA.getByRole("link", { name: /Protezione speciale/ }).first().click();
  await expect(page.getByPlaceholder("Nuova nota su «Protezione speciale»…")).toBeVisible();
  await page.fill("textarea[name=testo]", "Inviata PEC alla Commissione.");
  await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
  await expect(praticaA.getByText("Inviata PEC alla Commissione.")).toBeVisible();
  const { data: nota } = await db.from("client_notes").select("id, case_id").eq("testo", "Inviata PEC alla Commissione.").single();
  expect(nota!.case_id).toBe(a!.id);
  await expect(page.getByText("Telefonata generica: chiede informazioni.")).toBeHidden(); // Generale è chiusa

  // la pratica B non la vede; poi la nota viene spostata in B
  await praticaB.getByRole("link", { name: /Cittadinanza italiana/ }).first().click();
  await expect(page.getByText("Inviata PEC alla Commissione.")).toBeHidden();
  await praticaA.getByRole("link", { name: /Protezione speciale/ }).first().click();
  const ignora = page.getByRole("button", { name: "Ignora" });
  if (await ignora.isVisible()) await ignora.click();
  await page.getByLabel(/Sposta la nota n\. \d+/).selectOption({ label: "Cittadinanza italiana" });
  await expect(praticaA.getByText("Inviata PEC alla Commissione.")).toBeHidden();
  expect((await db.from("client_notes").select("case_id").eq("id", nota!.id).single()).data!.case_id).toBe(b!.id);

  // documento caricato dentro la pratica B: non compare tra i documenti personali
  await page.goto(`/clienti/${id}?tab=pratiche&pratica=${b!.id}&sez=documenti`);
  await page.waitForLoadState("networkidle"); // pagina pronta prima di scegliere il file
  await page.setInputFiles("input[type=file][multiple]", DOC);
  await expect(page.getByText(/1 file caricati/)).toBeVisible();
  const { data: doc } = await db.from("documents").select("case_id").eq("client_id", id).single();
  expect(doc!.case_id).toBe(b!.id);
  await page.goto(`/clienti/${id}?tab=documenti`);
  await expect(page.getByText("Nessun documento in questa cartella.")).toBeVisible();

  // un documento non si può collegare alla pratica di un altro cliente
  const altro = await creaCliente({ nome: "Altro", cognome: "Cliente" });
  const { data: pAltro } = await db.from("cases").insert({ office_id, client_id: altro, tipo: "Rinnovo" }).select("id").single();
  const errore = await db.from("client_notes").insert({ office_id, client_id: id, numero: 0, testo: "x", case_id: pAltro!.id });
  expect(errore.error?.message).toContain("La pratica non appartiene a questo cliente");
});
