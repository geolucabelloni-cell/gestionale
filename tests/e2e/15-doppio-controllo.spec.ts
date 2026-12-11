import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";
import { ADMIN } from "../supporto/ambiente.mjs";
import { codiceTotp, prossimoCodice } from "../supporto/totp.mjs";

test.describe.configure({ mode: "serial" });

const OPERATORE = { email: "operatore.mfa@test.local", password: "PasswordOperatore1" };
let segretoAdmin = "";
let ultimoCodice: string | null = null;
/** Codice dell'app della sede centrale (mai lo stesso due volte di seguito). */
async function codiceAdmin() {
  ultimoCodice = await prossimoCodice(segretoAdmin, ultimoCodice);
  return ultimoCodice;
}

async function attivaDaPagina(page: Page) {
  await page.getByText("Non riesci a inquadrarlo?").click();
  const segreto = (await page.getByTestId("segreto-mfa").textContent())!.trim();
  await page.getByLabel("Codice a 6 cifre").fill(codiceTotp(segreto));
  await page.getByRole("button", { name: "Conferma" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/verifica"));
  return segreto;
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.getByRole("button", { name: /accedi/i }).click();
}

test.afterAll(async () => {
  // le altre prove entrano con la sola password
  await db.from("impostazioni_rete").upsert({ chiave: "mfa_obbligatoria", valore: false });
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  for (const u of data.users)
    for (const f of (await db.auth.admin.mfa.listFactors({ userId: u.id })).data?.factors ?? [])
      await db.auth.admin.mfa.deleteFactor({ userId: u.id, id: f.id });
});

test("doppio controllo: attivazione dal profilo, poi a ogni accesso serve il codice; senza codice niente dati", async ({ page, browser }) => {
  const cliente = await creaCliente({ nome: "Riservato", cognome: "Doppiocontrollo" });
  await accedi(page);
  await page.goto("/profilo");
  await expect(page.getByText("Non attivo: per entrare basta la password.")).toBeVisible();
  await page.getByRole("link", { name: "Attiva il doppio controllo" }).click();
  const segreto = await attivaDaPagina(page);
  segretoAdmin = segreto;
  ultimoCodice = codiceTotp(segreto);
  await page.goto("/profilo");
  await expect(page.getByText(/Attivo: all'accesso serve anche il codice/)).toBeVisible();

  // nuovo accesso: dopo la password chiede il codice
  const altra = await browser.newPage();
  await login(altra, ADMIN.email, ADMIN.password);
  await altra.waitForURL("**/verifica");
  await expect(altra.getByText("Inserisci il codice dell'app")).toBeVisible();
  // senza codice: nessuna pagina del gestionale (anche aprendo un indirizzo diretto)
  await altra.goto(`/clienti/${cliente}`);
  await expect(altra).toHaveURL(/\/verifica$/);
  await altra.getByLabel("Codice a 6 cifre").fill("000000");
  await altra.getByRole("button", { name: "Conferma" }).click();
  await expect(altra.getByText(/Codice non valido/)).toBeVisible();
  await altra.getByLabel("Codice a 6 cifre").fill(await codiceAdmin());
  await altra.getByRole("button", { name: "Conferma" }).click();
  await altra.waitForURL((u) => !u.pathname.startsWith("/verifica"));
  await altra.goto(`/clienti/${cliente}`);
  await expect(altra.getByRole("heading", { name: /Doppiocontrollo Riservato/ })).toBeVisible();
  await altra.close();

  // chi ha solo la password e interroga direttamente il database non vede nulla
  const diretto = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await diretto.auth.signInWithPassword(ADMIN);
  const { data: visti } = await diretto.from("clients").select("id").eq("id", cliente);
  expect(visti).toEqual([]);
  expect((await diretto.rpc("is_admin_rete")).data).toBe(false);
});

test("doppio controllo obbligatorio: chi non l'ha lo attiva al primo accesso; il titolare lo azzera se perde il telefono", async ({ page, browser }) => {
  const sede = await sedeDiProva();
  const { data: u } = await db.auth.admin.createUser({ email: OPERATORE.email, password: OPERATORE.password, email_confirm: true });
  await db.from("profiles").insert({ id: u.user!.id, email: OPERATORE.email, nome_completo: "Operatore Mfa", ruolo: "operatore", office_id: sede });

  // la sede centrale lo rende obbligatorio (con il proprio doppio controllo già attivo)
  await login(page, ADMIN.email, ADMIN.password);
  await page.waitForURL("**/verifica");
  await page.getByLabel("Codice a 6 cifre").fill(await codiceAdmin());
  await page.getByRole("button", { name: "Conferma" }).click();
  await page.waitForURL((x) => !x.pathname.startsWith("/verifica"));
  await page.goto("/impostazioni");
  await expect(page.getByText("Operatore Mfa")).toBeVisible();
  await expect(page.locator("div.flex-1", { hasText: "operatore.mfa@test.local" }).getByText("senza doppio controllo")).toBeVisible();
  await page.getByText("Avanzate").click();
  await page.getByLabel(/Doppio controllo obbligatorio per tutti/).check();
  await expect(page.getByText(/Doppio controllo obbligatorio: chi non l'ha attivato/)).toBeVisible();

  // l'operatore entra con la password e deve collegare il telefono prima di vedere qualsiasi cosa
  const op = await browser.newPage();
  await login(op, OPERATORE.email, OPERATORE.password);
  await op.waitForURL("**/verifica");
  await expect(op.getByText("Per entrare nel gestionale serve il doppio controllo")).toBeVisible();
  await op.goto("/clienti");
  await expect(op).toHaveURL(/\/verifica$/);
  await attivaDaPagina(op);
  await op.goto("/clienti");
  await expect(op.getByRole("heading", { name: "Clienti" })).toBeVisible();
  await op.close();

  // telefono perso: il titolare (qui la sede centrale) azzera, l'operatore lo ricollegherà
  await page.reload();
  const riga = page.locator("div.flex.flex-wrap", { hasText: "operatore.mfa@test.local" });
  await expect(riga.getByText("doppio controllo attivo")).toBeVisible();
  page.on("dialog", (d) => d.accept()); // conferma e avviso «Doppio controllo azzerato»
  await riga.getByRole("button", { name: "Azzera doppio controllo" }).click();
  await expect.poll(async () => (await db.auth.admin.mfa.listFactors({ userId: u.user!.id })).data!.factors.length).toBe(0);
});
