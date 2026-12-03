import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db } from "../supporto/aiuti";

test("documento eliminato: va nel cestino, si ripristina, dopo 30 giorni sparisce", async ({ page }) => {
  const id = await creaCliente({ nome: "Cestino", cognome: "Prova" });
  const { data: cli } = await db.from("clients").select("office_id").eq("id", id).single();
  const percorso = `${cli!.office_id}/${id}/contratto.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4"]), { contentType: "application/pdf" });
  const { data: doc } = await db.from("documents").insert({ client_id: id, office_id: cli!.office_id, nome: "Contratto.pdf", storage_path: percorso }).select("id").single();

  await accedi(page);
  await page.goto(`/clienti/${id}?tab=documenti`);
  page.once("dialog", (d) => d.accept());
  await page.getByTitle("Elimina").click();
  await expect(page.getByText("Documento spostato nel cestino")).toBeVisible();
  await expect(page.getByText("Nessun documento in questa cartella.")).toBeVisible();

  await page.getByRole("button", { name: /Cestino \(1\)/ }).click();
  await expect(page.getByText(/cancellazione definitiva tra 30 giorni/)).toBeVisible();
  await page.getByRole("button", { name: "Ripristina" }).click();
  await expect(page.getByText("Documento ripristinato")).toBeVisible();
  await expect(page.getByTitle("Scarica")).toBeVisible();

  // di nuovo nel cestino, poi la pulizia notturna dopo 30 giorni
  page.once("dialog", (d) => d.accept());
  await page.getByTitle("Elimina").click();
  await expect(page.getByText("Documento spostato nel cestino")).toBeVisible();
  const svuota = async () => (await (await page.request.get("/api/cron/svuota-cestino")).json()) as { cancellati: number };
  const fa = (giorni: number) => new Date(Date.now() - giorni * 86_400_000).toISOString();
  await db.from("documents").update({ eliminato_at: fa(20) }).eq("id", doc!.id);
  await svuota();
  expect((await db.from("documents").select("id").eq("id", doc!.id).maybeSingle()).data).not.toBeNull(); // ancora nei 30 giorni
  await db.from("documents").update({ eliminato_at: fa(31) }).eq("id", doc!.id);
  expect((await svuota()).cancellati).toBeGreaterThanOrEqual(1);
  expect((await db.from("documents").select("id").eq("id", doc!.id).maybeSingle()).data).toBeNull();
  expect((await db.storage.from("documenti").download(percorso)).error).toBeTruthy(); // file cancellato
});
