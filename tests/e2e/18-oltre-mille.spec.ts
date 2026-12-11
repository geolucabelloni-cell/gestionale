import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db, sedeDiProva } from "../supporto/aiuti";

/** Supabase restituisce al massimo 1000 righe per richiesta: le pagine non devono fermarsi lì. */
test("oltre 1000 righe: conteggi della rete, scadenze e chat WhatsApp con gli ultimi messaggi", async ({ page }) => {
  const sede = await sedeDiProva();
  const prima = (await db.from("clients").select("id", { count: "exact", head: true }).eq("office_id", sede)).count ?? 0;
  const inScadenza = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < 1200; i += 400)
    await db
      .from("clients")
      .insert(Array.from({ length: 400 }, (_, j) => ({ office_id: sede, nome: "Mille", cognome: `Prova${i + j}`, permesso_scadenza: inScadenza })));
  const tutti = (await db.from("clients").select("id", { count: "exact", head: true }).eq("office_id", sede)).count!;
  expect(tutti).toBe(prima + 1200);

  const cliente = await creaCliente({ nome: "Chat", cognome: "Lunghissima", telefono: "393339990001" });
  await db.from("whatsapp_messages").insert(
    Array.from({ length: 350 }, (_, i) => ({
      office_id: sede,
      client_id: cliente,
      telefono: "393339990001",
      direzione: i % 2 ? "out" : "in",
      testo: i === 349 ? "ULTIMO MESSAGGIO" : `messaggio ${i}`,
      wa_message_id: `lungo-${i}`,
      created_at: new Date(Date.now() - (350 - i) * 60_000).toISOString(),
    })),
  );

  await accedi(page);
  await page.goto("/rete");
  const riga = page.getByRole("row").filter({ hasText: "Sede di prova" });
  await expect(riga.getByRole("cell").nth(1)).toHaveText(String(tutti + 1));

  await page.goto("/scadenze?giorni=30");
  await expect(page.getByText("Prova1199", { exact: false }).first()).toBeVisible();

  await page.goto(`/whatsapp/393339990001?sede=${sede}`);
  await expect(page.getByText("ULTIMO MESSAGGIO")).toBeVisible();
  await expect(page.getByText("messaggio 0", { exact: true })).toHaveCount(0); // i più vecchi oltre i 300 non servono

  await db.from("clients").delete().eq("nome", "Mille");
});
