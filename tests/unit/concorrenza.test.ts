import { test } from "node:test";
import assert from "node:assert/strict";
import { moduloOriginale, normalizza, unisciModifiche } from "@/lib/concorrenza";

const originale = { telefono: "39333", email: null, note_generali: "prima", tags: ["A"] };

test("campi diversi cambiati da due colleghi: si uniscono", () => {
  const mie = { ...originale, email: "a@b.it" }; // io aggiungo l'email
  const attuale = { ...originale, telefono: "39444" }; // il collega ha cambiato il telefono
  const r = unisciModifiche(mie, originale, attuale);
  assert.deepEqual(r.inConflitto, []);
  assert.deepEqual(r.daSalvare, { email: "a@b.it" }); // il telefono del collega non viene toccato
});

test("stesso campo cambiato da entrambi in modo diverso: conflitto", () => {
  const mie = { ...originale, note_generali: "mia versione" };
  const attuale = { ...originale, note_generali: "versione del collega" };
  assert.deepEqual(unisciModifiche(mie, originale, attuale).inConflitto, ["note_generali"]);
  // «salva comunque»: vince il mio valore, solo su quel campo
  assert.deepEqual(unisciModifiche(mie, originale, attuale, true), { daSalvare: { note_generali: "mia versione" }, inConflitto: [] });
});

test("stesso campo cambiato da entrambi allo stesso valore: nessun conflitto", () => {
  const mie = { ...originale, tags: ["A", "B"] };
  assert.deepEqual(unisciModifiche(mie, originale, { ...mie }).inConflitto, []);
});

test("confronto tollerante su vuoti e date-ora", () => {
  assert.equal(normalizza(null), normalizza(""));
  assert.equal(normalizza("2026-12-03T09:00:00.000Z"), normalizza("2026-12-03T09:00:00+00:00"));
  assert.notEqual(normalizza("2026-12-03T09:00:00Z"), normalizza("2026-12-03T10:00:00Z"));
});

test("modulo originale: solo JSON valido", () => {
  const f = new FormData();
  f.set("originale", JSON.stringify([["nome", "Mario"], ["tags", "a"], ["tags", "b"]]));
  assert.deepEqual(moduloOriginale(f)!.getAll("tags"), ["a", "b"]);
  f.set("originale", "non json");
  assert.equal(moduloOriginale(f), null);
});
