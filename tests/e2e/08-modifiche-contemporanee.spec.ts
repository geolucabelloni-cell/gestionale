import { expect, test } from "@playwright/test";
import { accedi, creaCliente, db } from "../supporto/aiuti";

test("due colleghi modificano la stessa anagrafica: nessuno perde le modifiche", async ({ browser }) => {
  const id = await creaCliente({ nome: "Contemporaneo", cognome: "Prova", telefono: "393330000001" });
  const marco = await (await browser.newContext()).newPage();
  const giulia = await (await browser.newContext()).newPage();
  await accedi(marco);
  await accedi(giulia);
  await marco.goto(`/clienti/${id}/modifica`);
  await giulia.goto(`/clienti/${id}/modifica`);

  // Giulia corregge il telefono e salva per prima
  await giulia.fill("input[name=telefono]", "+39 333 0000002");
  await giulia.click("button:has-text('Salva')");
  await giulia.waitForURL(new RegExp(`/clienti/${id}$`));

  // Marco, con la pagina ancora aperta, aggiunge l'email: le due modifiche si uniscono
  await marco.fill("input[name=email]", "contemporaneo@prova.it");
  await marco.click("button:has-text('Salva')");
  await marco.waitForURL(new RegExp(`/clienti/${id}$`));
  let { data } = await db.from("clients").select("telefono, email, note_generali").eq("id", id).single();
  expect(data).toMatchObject({ telefono: "393330000002", email: "contemporaneo@prova.it" });

  // stesso campo cambiato da entrambi: ci si ferma e si spiega cosa è successo
  await marco.goto(`/clienti/${id}/modifica`);
  await giulia.goto(`/clienti/${id}/modifica`);
  await giulia.fill("textarea[name=note_generali]", "Nota di Giulia");
  await giulia.click("button:has-text('Salva')");
  await giulia.waitForURL(new RegExp(`/clienti/${id}$`));
  await marco.fill("textarea[name=note_generali]", "Nota di Marco");
  await marco.click("button:has-text('Salva')");
  await expect(marco.getByText(/un collega ha modificato gli stessi campi: Note generali \(ora è «Nota di Giulia», tu hai scritto «Nota di Marco»\)/)).toBeVisible();
  ({ data } = await db.from("clients").select("telefono, email, note_generali").eq("id", id).single());
  expect(data!.note_generali).toBe("Nota di Giulia"); // niente sovrascritto di nascosto
  await expect(marco.locator("textarea[name=note_generali]")).toHaveValue("Nota di Marco"); // quanto scritto resta nel modulo

  // Marco decide di tenere la sua versione
  await marco.getByRole("button", { name: "Salva comunque i miei valori" }).click();
  await marco.waitForURL(new RegExp(`/clienti/${id}$`));
  ({ data } = await db.from("clients").select("telefono, email, note_generali").eq("id", id).single());
  expect(data).toEqual({ telefono: "393330000002", email: "contemporaneo@prova.it", note_generali: "Nota di Marco" });
});

test("due colleghi modificano lo stesso appuntamento: orario e note si uniscono", async ({ browser }) => {
  const id = await creaCliente({ nome: "Agenda", cognome: "Contemporanea" });
  const { data: sede } = await db.from("clients").select("office_id").eq("id", id).single();
  const { data: app } = await db
    .from("appointments")
    .insert({ office_id: sede!.office_id, client_id: id, titolo: "Consulenza", inizio: "2031-01-06T09:00:00Z", fine: "2031-01-06T09:30:00Z" })
    .select("id")
    .single();
  const apri = async () => {
    const p = await (await browser.newContext()).newPage();
    await accedi(p);
    await p.goto("/agenda?settimana=2031-01-06");
    await p.getByText("10:00 Contemporanea Agenda").click();
    await expect(p.getByText("Modifica appuntamento")).toBeVisible();
    return p;
  };
  const marco = await apri();
  const giulia = await apri();

  await giulia.fill("input[name=ora]", "11:00");
  await giulia.click("form button:has-text('Salva')");
  await expect(giulia.getByText("11:00 Contemporanea Agenda")).toBeVisible();

  await marco.fill("textarea[name=note]", "Portare il passaporto");
  await marco.click("form button:has-text('Salva')");
  await expect(marco.getByText("Modifica appuntamento")).toBeHidden();

  const { data } = await db.from("appointments").select("inizio, note").eq("id", app!.id).single();
  expect(new Date(data!.inizio).toISOString()).toBe("2031-01-06T10:00:00.000Z"); // l'orario di Giulia resta
  expect(data!.note).toBe("Portare il passaporto"); // e la nota di Marco si aggiunge
});
