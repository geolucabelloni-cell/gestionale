import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db } from "../supporto/aiuti";

test("backup notturno: copia dei dati e dei documenti nello spazio privato, poi pulizia col cestino", async ({ page }) => {
  const id = await creaCliente({ nome: "Copia", cognome: "Sicura" });
  const { data: cli } = await db.from("clients").select("office_id").eq("id", id).single();
  const percorso = `${cli!.office_id}/${id}/permesso.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4 permesso"]), { contentType: "application/pdf" });
  const { data: doc } = await db.from("documents").insert({ client_id: id, office_id: cli!.office_id, nome: "Permesso.pdf", storage_path: percorso }).select("id").single();

  const r = await page.request.get("/api/cron/backup");
  expect(r.ok()).toBeTruthy();
  const stato = await r.json();
  expect(stato.dati).toMatch(/^dati\/\d{4}-\d{2}-\d{2}\.zip$/);
  expect(stato.copiati).toBeGreaterThanOrEqual(1);
  expect(stato.daCopiare).toBe(0);

  // la copia del file esiste ed è identica; il documento risulta copiato
  const copia = await db.storage.from("backup").download(percorso);
  expect(await copia.data!.text()).toBe("%PDF-1.4 permesso");
  expect((await db.from("documents").select("backup_at").eq("id", doc!.id).single()).data!.backup_at).not.toBeNull();
  // la copia dei dati contiene il cliente
  const zip = await db.storage.from("backup").download(stato.dati);
  expect(zip.data!.size).toBeGreaterThan(100);

  // un secondo giro non ricopia nulla
  expect((await (await page.request.get("/api/cron/backup")).json()).copiati).toBe(0);

  await accedi(page);

  // stato visibile nelle impostazioni
  await page.goto("/impostazioni");
  await expect(page.getByText("Copia automatica notturna (dentro Supabase)")).toBeVisible();
  await expect(page.getByText(/Ultima esecuzione/)).toBeVisible();
  await page.getByRole("button", { name: "Esegui ora" }).click();
  await expect(page.getByText(/tutti i documenti hanno una copia/)).toBeVisible({ timeout: 60_000 });

  // dopo i 30 giorni nel cestino sparisce anche la copia
  await db.from("documents").update({ eliminato_at: new Date(Date.now() - 31 * 86_400_000).toISOString() }).eq("id", doc!.id);
  await page.request.get("/api/cron/svuota-cestino");
  expect((await db.storage.from("backup").download(percorso)).error).toBeTruthy();
});
