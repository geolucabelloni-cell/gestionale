import { expect, test, type Page } from "@playwright/test";
import { accedi, attendi, db, sedeDiProva, webhookMeta } from "../supporto/aiuti";

const colonna = (page: Page, nome: string) => page.getByRole("region", { name: nome });
const scheda = (page: Page, nome: string) => page.getByRole("article", { name: `Scheda ${nome}` });

test.beforeAll(async () => {
  await db.from("offices").update({ wa_provider: "meta", wa_phone_number_id: "PHONE-TEST" }).eq("id", await sedeDiProva());
});

test("pipeline: da un messaggio WhatsApp alla pratica aperta, con le schede che si spostano da sole", async ({ page, baseURL }) => {
  // 1. un numero sconosciuto scrive su WhatsApp → nuova scheda
  const tel = "393409990001";
  expect((await webhookMeta(baseURL!, tel, "Moussa Diallo", { type: "text", text: { body: "Buongiorno, vorrei portare qui mia moglie" } })).status).toBe(200);
  const opp = await attendi(async () => (await db.from("opportunita").select("id, fase, origine").eq("telefono", tel).maybeSingle()).data, "scheda creata dal messaggio WhatsApp");
  expect(opp).toMatchObject({ fase: "nuovo", origine: "whatsapp" });

  await accedi(page);
  await page.goto("/pipeline");
  await expect(scheda(page, "Moussa Diallo")).toBeVisible();
  await expect(colonna(page, "Nuovo contatto").getByText("Moussa Diallo")).toBeVisible();

  // 2. si completa la scheda
  await scheda(page, "Moussa Diallo").getByRole("button").first().click();
  await page.fill("input[name=servizio]", "Ricongiungimento familiare");
  await page.selectOption("select[name=canale]", "Passaparola");
  await page.click("form button:has-text('Salva')");
  await expect(scheda(page, "Moussa Diallo").getByText("Ricongiungimento familiare")).toBeVisible();

  // 3. da richiamare: serve una data
  await scheda(page, "Moussa Diallo").getByRole("combobox").selectOption("da_richiamare");
  await page.getByRole("button", { name: "Tra 3 giorni" }).click();
  await page.getByRole("button", { name: "Conferma" }).click();
  await expect(colonna(page, "Da richiamare").getByText(/richiamare il/)).toBeVisible();

  // 4. consulenza fissata dall'agenda (precompilata) → la scheda si sposta da sola
  await scheda(page, "Moussa Diallo").getByRole("button").first().click();
  await page.getByRole("button", { name: "Fissa consulenza" }).click();
  await expect(page.locator("input[name=nominativo]")).toHaveValue("Moussa Diallo");
  await page.fill("input[name=data]", "2031-03-04");
  await page.fill("input[name=ora]", "10:00");
  await page.click("form button:has-text('Salva')");
  // prima di cambiare pagina il salvataggio deve essere finito (altrimenti il browser lo interrompe)
  await attendi(async () => (await db.from("opportunita").select("fase").eq("id", opp.id).single()).data?.fase === "consulenza_fissata", "scheda spostata in «Consulenza fissata»");
  await page.goto("/pipeline");
  await expect(colonna(page, "Consulenza fissata").getByText("Moussa Diallo")).toBeVisible();

  // 5. consulenza segnata come fatta → «Consulenza fatta»
  const { data: app } = await db.from("appointments").select("id").eq("telefono", tel).single();
  await db.from("appointments").update({ stato: "completato" }).eq("id", app!.id);
  await page.goto("/pipeline");
  await expect(colonna(page, "Consulenza fatta").getByText("Moussa Diallo")).toBeVisible();

  // 6. scheda cliente creata dalla pipeline → collegata da sola grazie al telefono
  await scheda(page, "Moussa Diallo").getByRole("button").first().click();
  await page.getByRole("link", { name: "Crea scheda cliente" }).click();
  await expect(page.locator("input[name=cognome]")).toHaveValue("Diallo");
  await page.click("button:has-text('Salva')");
  await page.waitForURL(/\/clienti\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/").pop()!;
  expect((await db.from("opportunita").select("client_id").eq("id", opp!.id).single()).data!.client_id).toBe(clientId);

  // 7. pratica aperta → la scheda si chiude come vinta, con il compenso come valore
  await db.from("cases").insert({ client_id: clientId, office_id: await sedeDiProva(), tipo: "Ricongiungimento familiare", compenso: 900 });
  await page.goto("/pipeline");
  await expect(colonna(page, "Pratica aperta").getByText("Diallo Moussa")).toBeVisible();
  await expect(scheda(page, "Diallo Moussa").getByText(/900 €/)).toBeVisible();
  const passaggi = (await db.from("opportunita_storico").select("a").eq("opportunita_id", opp!.id).order("id")).data!.map((x) => x.a);
  expect(passaggi).toEqual(["nuovo", "da_richiamare", "consulenza_fissata", "consulenza_fatta", "pratica_aperta"]);
  await expect(page.getByText(/1 pratiche aperte/)).toBeVisible();
});

test("pipeline: contatto inserito a mano, trascinato in «Perso» con il motivo; ritardi in rosso", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 }); // schermo da ufficio: tutte le colonne visibili
  await accedi(page);
  await page.goto("/pipeline");
  await page.getByRole("button", { name: "Nuovo contatto" }).click();
  await page.fill("input[name=nominativo]", "Ana Pereira");
  await page.fill("input[name=telefono]", "+39 347 1234567");
  await page.fill("input[name=servizio]", "Cittadinanza italiana");
  await page.click("form button:has-text('Salva')");
  await expect(colonna(page, "Nuovo contatto").getByText("Ana Pereira")).toBeVisible();

  await scheda(page, "Ana Pereira").dragTo(colonna(page, "Perso"));
  await page.selectOption("select[name=motivo]", "Prezzo");
  await page.getByRole("button", { name: "Conferma" }).click();
  await expect(colonna(page, "Perso").getByText("Prezzo")).toBeVisible();
  const { data } = await db.from("opportunita").select("fase, motivo_perso, chiusa_at").eq("nominativo", "Ana Pereira").single();
  expect(data).toMatchObject({ fase: "perso", motivo_perso: "Prezzo" });
  expect(data!.chiusa_at).not.toBeNull();

  // una scheda da richiamare con la data passata è in rosso e compare nel menu
  await db.from("opportunita").insert({ office_id: await sedeDiProva(), nominativo: "Richiamo Scaduto", fase: "da_richiamare", prossimo_contatto: "2026-01-01" });
  await page.goto("/pipeline");
  await expect(scheda(page, "Richiamo Scaduto").getByText(/richiamare dal 01\/01\/2026/)).toBeVisible();
  await expect(page.getByText(/da gestire subito/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Pipeline contatti\s*\d+/ })).toBeVisible();
});
