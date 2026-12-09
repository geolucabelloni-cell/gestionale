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
  const svuota = async () => (await (await page.request.get("/api/cron/svuota-cestino")).json()) as { documenti: number };
  const fa = (giorni: number) => new Date(Date.now() - giorni * 86_400_000).toISOString();
  await db.from("documents").update({ eliminato_at: fa(20) }).eq("id", doc!.id);
  await svuota();
  expect((await db.from("documents").select("id").eq("id", doc!.id).maybeSingle()).data).not.toBeNull(); // ancora nei 30 giorni
  await db.from("documents").update({ eliminato_at: fa(31) }).eq("id", doc!.id);
  expect((await svuota()).documenti).toBeGreaterThanOrEqual(1);
  expect((await db.from("documents").select("id").eq("id", doc!.id).maybeSingle()).data).toBeNull();
  expect((await db.storage.from("documenti").download(percorso)).error).toBeTruthy(); // file cancellato
});

test("cliente e pratica nel cestino: spariscono, si ripristinano, dopo 30 giorni vengono cancellati", async ({ page }) => {
  const id = await creaCliente({ nome: "Ritorno", cognome: "Cestinato" });
  const { data: cli } = await db.from("clients").select("office_id").eq("id", id).single();
  const { data: pratica } = await db.from("cases").insert({ client_id: id, office_id: cli!.office_id, tipo: "Ricongiungimento familiare" }).select("id").single();
  await db.from("client_notes").insert({ client_id: id, office_id: cli!.office_id, numero: 0, testo: "Prima visita" });
  const percorso = `${cli!.office_id}/${id}/passaporto.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4"]), { contentType: "application/pdf" });
  await db.from("documents").insert({ client_id: id, office_id: cli!.office_id, nome: "Passaporto.pdf", storage_path: percorso });
  await accedi(page);

  // pratica (aperta direttamente: la scheda si aprirebbe su «Generale», dove c'è la nota più recente)
  await page.goto(`/clienti/${id}?tab=pratiche&pratica=${pratica!.id}`);
  page.once("dialog", (d) => d.accept());
  await page.getByTitle("Elimina pratica").click();
  await expect(page.getByRole("region", { name: "Pratica Ricongiungimento familiare" })).toBeHidden();
  await page.goto("/cestino");
  const rigaPratica = page.locator("div.flex", { hasText: "Ricongiungimento familiare" }).last();
  await rigaPratica.getByRole("button", { name: "Ripristina" }).click();
  await expect(page.getByRole("region", { name: "Pratica Ricongiungimento familiare" })).toBeHidden();
  await page.goto(`/clienti/${id}?tab=pratiche`);
  await expect(page.getByRole("region", { name: "Pratica Ricongiungimento familiare" })).toBeVisible();

  // cliente
  await page.goto(`/clienti/${id}`);
  page.once("dialog", (d) => d.accept());
  await page.getByLabel("Altre azioni").click(); // «Elimina» sta nel menu ⋯
  await page.getByRole("button", { name: "Elimina", exact: true }).click();
  await expect(page.getByText("Cliente spostato nel cestino")).toBeVisible();
  await page.goto("/clienti?q=Cestinato");
  await expect(page.getByText("Cestinato Ritorno")).toBeHidden();
  await page.goto(`/clienti/${id}`);
  await expect(page.getByText("Pagina non trovata")).toBeVisible();
  await page.goto("/cestino");
  await expect(page.getByText(/Clienti \(1\)/)).toBeVisible();
  await page.locator("div.flex", { hasText: "Cestinato Ritorno" }).last().getByRole("button", { name: "Ripristina" }).click();
  await expect(page.getByText("Cestinato Ritorno")).toBeHidden();
  await page.goto(`/clienti/${id}`);
  await expect(page.getByText("Prima visita")).toBeVisible(); // il diario torna com'era

  // cancellazione definitiva dopo 30 giorni, con i file
  await db.from("clients").update({ eliminato_at: new Date(Date.now() - 31 * 86_400_000).toISOString() }).eq("id", id);
  const esito = (await (await page.request.get("/api/cron/svuota-cestino")).json()) as { clienti: number };
  expect(esito.clienti).toBeGreaterThanOrEqual(1);
  expect((await db.from("clients").select("id").eq("id", id).maybeSingle()).data).toBeNull();
  expect((await db.from("cases").select("id").eq("id", pratica!.id).maybeSingle()).data).toBeNull();
  expect((await db.storage.from("documenti").download(percorso)).error).toBeTruthy();
});
