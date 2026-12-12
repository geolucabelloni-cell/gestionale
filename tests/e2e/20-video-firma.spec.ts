import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

// webcam e microfono finti del browser di prova (immagine e suono sintetici)
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }, permissions: ["camera", "microphone"] });

test("video della firma della procura: consenso obbligatorio, registrazione, salvataggio nella pratica con impronta", async ({ page }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Samir", cognome: "Firmante" });
  const { data: pratica } = await db.from("cases").insert({ client_id: cliente, office_id: sede, tipo: "Ricorso" }).select("id").single();

  await accedi(page);
  await page.goto(`/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=documenti`);
  await page.getByRole("button", { name: "Registra firma procura" }).click();
  const finestra = page.getByRole("dialog", { name: "Registra firma procura" });
  const avvia = finestra.getByRole("button", { name: "Avvia registrazione" });
  await expect(avvia).toBeDisabled(); // senza consenso non parte
  await finestra.getByText(/acconsente/).click();
  await expect(avvia).toBeEnabled();
  await avvia.click();
  await expect(finestra.getByText(/REC 0:0[2-9]/)).toBeVisible({ timeout: 10_000 });
  await finestra.getByRole("button", { name: "Ferma" }).click();
  await expect(finestra.getByLabel("Video registrato")).toBeVisible();
  await finestra.getByRole("button", { name: "Salva nella pratica" }).click();
  await expect(finestra).toBeHidden({ timeout: 30_000 });

  const { data: doc } = await db
    .from("documents")
    .select("id, nome, mime_type, dimensione, storage_path, case_id, folders(nome)")
    .eq("client_id", cliente)
    .single();
  expect(doc!.nome).toMatch(/^Firma procura - Firmante Samir - \d{2}[A-Z]{3}\d{2}\.webm$/);
  expect(doc!.mime_type).toBe("video/webm");
  expect(doc!.case_id).toBe(pratica!.id);
  expect((doc!.folders as unknown as { nome: string }).nome).toBe("Procure");
  expect(doc!.dimensione).toBeGreaterThan(1000);
  // impronta registrata = impronta del file nell'archivio
  const { data: file } = await db.storage.from("documenti").download(doc!.storage_path);
  const impronta = crypto
    .createHash("sha256")
    .update(Buffer.from(await file!.arrayBuffer()))
    .digest("hex");
  const { data: voce } = await db.from("audit_log").select("dettagli").eq("azione", "registra_video_firma").eq("entita_id", doc!.id).single();
  expect((voce!.dettagli as { sha256: string; consenso: boolean }).sha256).toBe(impronta);
  const { data: nota } = await db.from("client_notes").select("testo, case_id").eq("client_id", cliente).single();
  expect(nota!.testo).toMatch(/Registrata la firma della procura \(video con audio/);
  expect(nota!.case_id).toBe(pratica!.id);
  await expect(page.getByText(/Firma procura - Firmante Samir/)).toBeVisible();
});
