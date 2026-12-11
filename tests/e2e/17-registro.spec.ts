import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

test("registro: accessi (anche falliti), consultazioni di schede e documenti, ultimo accesso degli utenti", async ({ page }) => {
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Consultato", cognome: "Registro" });
  const percorso = `${sede}/${cliente}/permesso.pdf`;
  await db.storage.from("documenti").upload(percorso, new Blob(["%PDF-1.4"]), { contentType: "application/pdf" });
  const { data: doc } = await db
    .from("documents")
    .insert({ client_id: cliente, office_id: sede, nome: "Permesso.pdf", storage_path: percorso })
    .select("id")
    .single();
  const { data: u } = await db.auth.admin.createUser({ email: "mai.entrato@test.local", password: "PasswordMai1", email_confirm: true });
  await db.from("profiles").insert({ id: u.user!.id, email: "mai.entrato@test.local", nome_completo: "Mai Entrato", ruolo: "operatore", office_id: sede });

  // un tentativo sbagliato, poi l'accesso giusto
  await page.goto("/login");
  await page.fill("#email", "admin@test.local");
  await page.fill("#password", "sbagliata");
  await page.click("button:has-text('Accedi')");
  await expect(page.getByText(/Email o password non corretti/)).toBeVisible();
  await accedi(page);

  // consultazioni: due aperture della stessa scheda nella stessa ora = una sola riga
  await page.goto(`/clienti/${cliente}`);
  await page.goto(`/clienti/${cliente}`);
  await page.request.get(`/api/documenti/${doc!.id}`, { maxRedirects: 0 });
  await expect
    .poll(async () => (await db.from("audit_log").select("azione").in("entita_id", [cliente, doc!.id])).data!.map((r) => r.azione).sort())
    .toEqual(["apre_documento", "apre_scheda_cliente"]);

  await page.goto("/registro");
  const accessi = page.getByRole("table", { name: "Accessi" });
  await expect(accessi.getByText("password sbagliata").first()).toBeVisible();
  await expect(accessi.getByText("entrato").first()).toBeVisible();
  await expect(page.getByText(/tentativi di accesso falliti nelle ultime 24 ore/)).toBeVisible();
  await page.getByRole("link", { name: "Attività", exact: true }).click();
  const attivita = page.getByRole("table", { name: "Attività" });
  await expect(
    attivita.getByRole("row").filter({ hasText: "Ha aperto la scheda del cliente" }).getByRole("link", { name: "Registro Consultato" }),
  ).toBeVisible();
  await expect(attivita.getByRole("row").filter({ hasText: "Ha aperto un documento" }).getByText("Permesso.pdf")).toBeVisible();

  // pulizia periodica degli account
  await page.goto("/impostazioni");
  const riga = page.locator("div.flex.flex-wrap", { hasText: "mai.entrato@test.local" });
  await expect(riga.getByText("Ultimo accesso: mai")).toBeVisible();
  await expect(riga.getByText("da controllare: nessun accesso da 60 giorni")).toBeVisible();
  await expect(page.locator("div.flex.flex-wrap", { hasText: "admin@test.local" }).getByText(/Ultimo accesso: \d/)).toBeVisible();
});

test("il registro non è visibile agli operatori", async ({ page }) => {
  await accedi(page, "mai.entrato@test.local", "PasswordMai1");
  await page.goto("/registro");
  await expect(page).toHaveURL((u) => u.pathname === "/");
  await expect(page.getByRole("link", { name: "Registro accessi" })).toHaveCount(0);
});
