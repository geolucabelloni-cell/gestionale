import { expect, test } from "@playwright/test";
import { accedi, db } from "../supporto/aiuti";
import { ADMIN } from "../supporto/ambiente.mjs";

test("5 password sbagliate: utente bloccato per 15 minuti, anche con la password giusta; gli altri entrano", async ({ page }) => {
  const email = "bloccato@test.local";
  const { data: u } = await db.auth.admin.createUser({ email, password: "PasswordGiusta1", email_confirm: true });
  await db
    .from("profiles")
    .insert({
      id: u.user!.id,
      email,
      nome_completo: "Utente Bloccato",
      ruolo: "operatore",
      office_id: (await db.from("offices").select("id").eq("nome", "Sede di prova").single()).data!.id,
    });
  const prova = async (password: string) => {
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.click("button:has-text('Accedi')");
  };
  for (let i = 1; i <= 3; i++) {
    await prova("sbagliata" + i);
    await expect(page.getByText(/Email o password non corretti/)).toBeVisible();
  }
  await expect(page.getByText("Ancora 2 tentativi prima del blocco di 15 minuti.")).toBeVisible();
  await prova("sbagliata4");
  await expect(page.getByText("Ancora 1 tentativo prima del blocco")).toBeVisible();
  await prova("sbagliata5");
  await expect(page.getByText(/Troppi tentativi sbagliati: accesso bloccato per 15 minuti/)).toBeVisible();
  await prova("PasswordGiusta1"); // anche quella giusta: bisogna aspettare
  await expect(page.getByText(/accesso bloccato per 1[45] minuti/)).toBeVisible();
  expect((await db.from("tentativi_accesso").select("id").eq("email", email).eq("riuscito", false)).data!.length).toBe(5);

  // un altro utente entra normalmente; passati i 15 minuti si sblocca
  await accedi(page);
  await db
    .from("tentativi_accesso")
    .update({ creato_at: new Date(Date.now() - 16 * 60_000).toISOString() })
    .eq("email", email);
  await page.context().clearCookies();
  await prova("PasswordGiusta1");
  await page.waitForURL((x) => x.pathname === "/");
});

test("uscita automatica dopo 60 minuti senza attività, con avviso; «Resta collegato» la rimanda", async ({ page }) => {
  await page.clock.install();
  await accedi(page);
  await expect(
    page
      .getByText(ADMIN.email.split("@")[0])
      .first()
      .or(page.getByRole("link", { name: "Dashboard" })),
  ).toBeVisible();
  await page.clock.fastForward("58:30");
  await expect(page.getByRole("alertdialog", { name: "Uscita per inattività" })).toBeVisible();
  await page.getByRole("button", { name: "Resta collegato" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await page.clock.fastForward("59:00");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.clock.fastForward("02:05");
  await page.waitForURL("**/login?motivo=inattivita");
  await expect(page.getByText(/sei uscito dopo 60 minuti senza attività/)).toBeVisible();
  await page.goto("/clienti");
  await expect(page).toHaveURL(/\/login/); // sessione chiusa davvero
});
