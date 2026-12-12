import { test, expect, devices } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

/**
 * Il gestionale dal telefono: si installa come app (manifest, icone) e le pagine principali
 * stanno nella larghezza dello schermo (niente scorrimento orizzontale della pagina).
 */
// stesso schermo di un iPhone 13 (con Chromium, il browser delle prove)
const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices["iPhone 13"];
test.use({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });

const FOTO = process.env.FOTO_TELEFONO; // cartella dove salvare le schermate (solo per controllo a mano)

async function senzaScorrimento(page: import("@playwright/test").Page, nome: string) {
  await page.waitForLoadState("networkidle");
  if (FOTO) await page.screenshot({ path: `${FOTO}/${nome}.png`, fullPage: true });
  const largo = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    // elementi che escono dallo schermo (esclusi quelli dentro un contenitore che scorre da solo)
    const fuori: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= w + 1) continue;
      let p = el.parentElement,
        scorre = false;
      while (p && p !== document.body) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden)/.test(s.overflowX) && p.getBoundingClientRect().right <= w + 1) {
          scorre = true;
          break;
        }
        p = p.parentElement;
      }
      if (!scorre) fuori.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} (${Math.round(r.right)}px)`);
    }
    return { pagina: document.documentElement.scrollWidth, schermo: w, fuori: fuori.slice(0, 5) };
  });
  expect(largo.pagina, `${nome}: la pagina scorre di lato. Elementi fuori: ${largo.fuori.join(" | ")}`).toBeLessThanOrEqual(largo.schermo);
}

test("installabile come app: manifest e icone, anche senza accesso", async ({ request }) => {
  const r = await request.get("/manifest.webmanifest");
  expect(r.ok()).toBe(true);
  const m = await r.json();
  expect(m.display).toBe("standalone");
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const i of m.icons) expect((await request.get(i.src)).ok(), i.src).toBe(true);
  expect((await request.get("/apple-icon.png")).ok()).toBe(true);
});

test("le pagine principali stanno nello schermo del telefono", async ({ page }) => {
  test.setTimeout(180_000);
  const sede = await sedeDiProva();
  const cliente = await creaCliente({ nome: "Telefonina Maria Concetta", cognome: "Schermopiccolo De Larghissimis", telefono: "393331234567" });
  const { data: pratica } = await db
    .from("cases")
    .insert({
      client_id: cliente,
      office_id: sede,
      tipo: "Ricongiungimento familiare con nulla osta della Prefettura",
      descrizione: "Pratica con una descrizione lunga",
    })
    .select("id")
    .single();
  await db.from("client_notes").insert({
    client_id: cliente,
    office_id: sede,
    case_id: pratica!.id,
    numero: 1,
    testo:
      "Nota molto lunga con un indirizzo PEC senza spazi immigrazione.prefettura.provinciadiqualcosa@pec.interno.it e un link https://www.esempio.it/percorso/molto/lungo/senza/spazi",
  });
  await db
    .from("tasks")
    .insert({
      office_id: sede,
      client_id: cliente,
      case_id: pratica!.id,
      titolo: "Richiamare per documenti mancanti",
      scadenza: "2026-12-20",
      priorita: "alta",
    });

  await accedi(page);
  const pagine: [string, string][] = [
    ["dashboard", "/"],
    ["clienti", "/clienti"],
    ["cliente-pratiche", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}`],
    ["cliente-documenti-pratica", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=documenti`],
    ["cliente-agenda", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=agenda`],
    ["cliente-pagamenti", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pagamenti`],
    ["cliente-pec", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=pec`],
    ["cliente-checklist", `/clienti/${cliente}?tab=pratiche&pratica=${pratica!.id}&sez=checklist`],
    ["cliente-documenti", `/clienti/${cliente}?tab=documenti`],
    ["cliente-whatsapp", `/clienti/${cliente}?tab=whatsapp`],
    ["cliente-anagrafica", `/clienti/${cliente}?tab=anagrafica`],
    ["cliente-modifica", `/clienti/${cliente}/modifica`],
    ["cliente-nuovo", "/clienti/nuovo"],
    ["agenda", "/agenda"],
    ["scadenze", "/scadenze"],
    ["pipeline", "/pipeline"],
    ["whatsapp", "/whatsapp"],
    ["pec", "/pec"],
    ["profilo", "/profilo"],
    ["impostazioni", "/impostazioni"],
    ["cestino", "/cestino"],
    ["registro", "/registro"],
    ["rete", "/rete"],
    ["modelli", "/modelli"],
    ["importa", "/importa"],
  ];
  const errori: string[] = [];
  for (const [nome, url] of pagine) {
    await page.goto(url);
    try {
      await senzaScorrimento(page, nome);
    } catch (e) {
      errori.push(e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  }
  expect(errori, errori.join("\n")).toEqual([]);

  // agenda sul telefono: un giorno alla volta, si parte da oggi (di domenica da lunedì)
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const giorno = new Date(oggi + "T12:00:00Z").getUTCDay() === 0 ? new Date(Date.parse(oggi + "T12:00:00Z") + 86400000).toISOString().slice(0, 10) : oggi;
  await db.from("appointments").insert({
    office_id: sede,
    client_id: cliente,
    titolo: "Consulenza ricongiungimento",
    inizio: new Date(`${giorno}T10:30:00+01:00`).toISOString(),
    fine: new Date(`${giorno}T11:00:00+01:00`).toISOString(),
  });
  await page.goto("/agenda");
  const delGiorno = page.getByLabel("Appuntamenti del giorno");
  await expect(delGiorno).toContainText("10:30");
  await expect(delGiorno).toContainText("Consulenza ricongiungimento");
  await delGiorno.getByRole("button", { name: /Consulenza ricongiungimento/ }).click();
  await expect(page.getByRole("heading", { name: "Modifica appuntamento" })).toBeVisible();

  // il menu si apre e porta alle pagine
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("link", { name: "Clienti" }).first().click();
  await expect(page).toHaveURL(/\/clienti/);
});
