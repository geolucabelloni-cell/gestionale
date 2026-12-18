import { expect, test } from "@playwright/test";
import { accedi, attendi, db, sedeDiProva, webhookMeta } from "../supporto/aiuti";

test.describe.configure({ mode: "serial" });

const PW = "Password123!";
let asti = "";

test.beforeAll(async () => {
  await db
    .from("offices")
    .update({ wa_provider: "meta", wa_phone_number_id: "PHONE-TEST" })
    .eq("id", await sedeDiProva());
  asti = (await db.from("offices").insert({ nome: "Asti multisede" }).select("id").single()).data!.id;
});

test("utente su due sedi: la sede centrale le assegna, lui sceglie per quale lavora", async ({ page, browser }) => {
  const sede = await sedeDiProva();
  const email = "collaboratore.multisede@test.local";
  const { data: u } = await db.auth.admin.createUser({ email, password: PW, email_confirm: true });
  await db.from("profiles").insert({ id: u.user!.id, email, ruolo: "operatore", office_id: sede, nome_completo: "Carla Collaboratrice" });
  await db.from("clients").insert({ office_id: asti, nome: "Asia", cognome: "Astigiana" });

  // la sede centrale assegna Asti oltre alla sede di base
  await accedi(page);
  await page.goto(`/impostazioni?sede=${sede}`);
  const riga = page
    .locator("div", { hasText: "Carla Collaboratrice" })
    .filter({ has: page.getByRole("button", { name: /^Sedi \(/ }) })
    .last();
  await riga.getByRole("button", { name: /^Sedi \(/ }).click();
  const sedi = page.getByLabel("Sedi dell'utente");
  await sedi.getByLabel("Asti multisede").check();
  await sedi.getByRole("button", { name: "Salva sedi" }).click();
  await expect(sedi.getByText("Lavora in 2 sedi")).toBeVisible();

  // il collaboratore vede i clienti di entrambe le sedi e sceglie la sede attiva
  const ctx = await browser.newContext();
  const pagina = await ctx.newPage();
  await accedi(pagina, email, PW);
  await pagina.goto("/clienti?q=Astigiana");
  await expect(pagina.getByText("Astigiana").first()).toBeVisible();
  const selettore = pagina.getByLabel("Sede attiva").first();
  await expect(selettore).toBeVisible();
  await selettore.selectOption({ label: "Asti multisede" });
  await expect.poll(async () => (await db.from("profiles").select("office_id").eq("id", u.user!.id).single()).data!.office_id).toBe(asti);
  // un cliente nuovo: si sceglie la sede (proposta quella attiva)
  await pagina.goto("/clienti/nuovo");
  await expect(pagina.locator("select[name=office_id] option").first()).toHaveText("Asti multisede");
  await pagina.locator("input[name=nome]").fill("Nuovo");
  await pagina.locator("input[name=cognome]").fill("Astigiano");
  await pagina.getByRole("button", { name: "Salva" }).first().click();
  await pagina.waitForURL(/\/clienti\/[0-9a-f-]{36}/);
  const { data: creato } = await db.from("clients").select("office_id").eq("cognome", "Astigiano").single();
  expect(creato!.office_id).toBe(asti);
  await ctx.close();
});

test("WhatsApp di un cliente registrato in un'altra sede: avviso e trasferimento della chat, senza doppioni", async ({ page, baseURL }) => {
  const sede = await sedeDiProva();
  const { data: cli } = await db
    .from("clients")
    .insert({ office_id: asti, nome: "Omar", cognome: "Altrasede", tags: ["5151ss"] })
    .select("id")
    .single();
  await webhookMeta(baseURL!, "393405151000", "5151ss ALTRASEDE Omar", { type: "text", text: { body: "Buongiorno, novità?" } });
  await attendi(async () => (await db.from("whatsapp_messages").select("id").eq("telefono", "393405151000").maybeSingle()).data, "messaggio arrivato");

  await accedi(page);
  await page.goto(`/whatsapp/393405151000?sede=${sede}`);
  const avviso = page.getByRole("alert").filter({ hasText: "È cliente della sede Asti multisede" });
  await expect(avviso).toContainText("Altrasede Omar");
  await avviso.getByRole("button", { name: "Trasferisci la chat alla sede Asti multisede" }).click();
  await page.waitForURL(new RegExp(`sede=${asti}`));
  await expect(page.getByRole("link", { name: "Scheda cliente" })).toBeVisible();
  const { data: msg } = await db.from("whatsapp_messages").select("office_id, client_id, canale_office_id").eq("telefono", "393405151000").single();
  expect(msg).toEqual({ office_id: asti, client_id: cli!.id, canale_office_id: sede });

  // i messaggi successivi allo stesso numero vanno direttamente nella sede del cliente
  await webhookMeta(baseURL!, "393405151000", "5151ss ALTRASEDE Omar", { type: "text", text: { body: "Grazie" } });
  await expect
    .poll(
      async () => (await db.from("whatsapp_messages").select("office_id").eq("telefono", "393405151000").eq("testo", "Grazie").maybeSingle()).data?.office_id,
    )
    .toBe(asti);
  // nessun cliente doppione creato
  expect((await db.from("clients").select("id").eq("cognome", "Altrasede")).data).toHaveLength(1);
});
