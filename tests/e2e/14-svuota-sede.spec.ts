import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

test("svuota la sede prima di una nuova importazione: copia di sicurezza, poi cancella i dati e tiene la configurazione", async ({ page }) => {
  const sede = await sedeDiProva();
  await db.from("impostazioni_rete").upsert({ chiave: "importazione_attiva", valore: true });
  const cliente = await creaCliente({ nome: "Da", cognome: "Cancellare" });
  const percorso = `${sede}/${cliente}/caricato-a-mano.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4 a mano"]), { contentType: "application/pdf" });
  await db.from("documents").insert({ client_id: cliente, office_id: sede, nome: "A mano.pdf", storage_path: percorso, origine: "caricamento" });
  await db.from("tasks").insert({ office_id: sede, titolo: "Attività senza cliente" });
  await db.from("whatsapp_messages").insert({ office_id: sede, telefono: "393330000000", direzione: "in", testo: "ciao", wa_message_id: "svuota-1" });
  await db.from("office_secrets").upsert({ office_id: sede, pec_uid_arrivo: 55 });
  const { data: utentiPrima } = await db.from("profiles").select("id").eq("office_id", sede);

  await accedi(page);
  await page.goto("/importa");
  await page.getByText("Ripartire da zero").click();
  const pulsante = page.getByRole("button", { name: "Svuota la sede" });
  await expect(pulsante).toBeDisabled();
  await page.getByLabel("Scrivi CANCELLA TUTTO per confermare").fill("cancella tutto");
  page.once("dialog", (d) => d.accept());
  await pulsante.click();
  await expect(page.getByText(/Sede svuotata: \d+ clienti/)).toBeVisible({ timeout: 120_000 });

  for (const t of ["clients", "documents", "tasks", "whatsapp_messages", "client_notes", "cases", "payments", "pec_messaggi"] as const) {
    const { count } = await db.from(t).select("id", { count: "exact", head: true }).eq("office_id", sede);
    expect(count, t).toBe(0);
  }
  // configurazione intatta, casella PEC da rileggere
  expect((await db.from("profiles").select("id").eq("office_id", sede)).data!.length).toBe(utentiPrima!.length);
  expect((await db.from("offices").select("id").eq("id", sede)).data!.length).toBe(1);
  expect((await db.from("office_secrets").select("pec_uid_arrivo").eq("office_id", sede).single()).data!.pec_uid_arrivo).toBe(0);
  // file tolto dall'archivio, ma la copia di sicurezza resta (dati e documento)
  expect((await db.storage.from("documenti").download(percorso)).error).toBeTruthy();
  expect((await db.storage.from("backup").download(percorso)).error).toBeNull();
  const { data: copie } = await db.storage.from("backup").list("dati", { search: "prima-di-svuotare" });
  expect(copie!.length).toBeGreaterThan(0);
  // registrato nel registro attività
  expect((await db.from("audit_log").select("id").eq("azione", "svuota_sede").eq("office_id", sede)).data!.length).toBe(1);
});
