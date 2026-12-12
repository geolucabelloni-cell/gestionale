import { test } from "node:test";
import assert from "node:assert/strict";
import { leggiPagamentiNote } from "../../src/lib/pagamenti-note";

const OGGI = "2026-12-12";
const nota = (...blocchi: string[][]) => blocchi.map((b) => b.join("\n")).join("\n------------------------------\n");

test("blocco in cima: preventivo, acconti con data e metodo; firma dell'operatore ignorata", () => {
  const e = leggiPagamentiNote(
    "100",
    nota(
      ["PROT. SPECIALE 1500", "ACC 500 12.03.23 contanti", "ACCONTO 300 (15/04/2023) bonifico", "Operatore Uno 12.03.2023 10:22:11"],
      ["inoltrata pec commissione", "Operatore Due 20.04.2023 09:00:00"],
    ),
    "2023-03-12",
    OGGI,
  );
  assert.deepEqual(e.preventivi, { principale: 1500 });
  assert.deepEqual(
    e.pagamenti.map((p) => [p.importo, p.data, p.metodo, p.tipo, p.sezione]),
    [
      [500, "2023-03-12", "contanti", "acconto", "principale"],
      [300, "2023-04-15", "bonifico", "acconto", "principale"],
    ],
  );
  assert.equal(e.scelte.length, 0);
  assert.equal(e.problemi.length, 0);
});

test("due sezioni in cima (pratica e ricorso) restano separate", () => {
  const e = leggiPagamentiNote("101", nota(["PREV 1200", "ACC 400 01.02.24", "RICORSO 800", "ACC 200 01.06.24 POS", "Op 01.02.2024 10:00:00"]), null, OGGI);
  assert.deepEqual(e.preventivi, { principale: 1200, ricorso: 800 });
  assert.deepEqual(
    e.pagamenti.map((p) => [p.sezione, p.importo, p.metodo]),
    [
      ["principale", 400, "altro"],
      ["ricorso", 200, "pos"],
    ],
  );
});

test("diario: pagamento già in cima = doppione; nuovo = da verificare; bollettino escluso", () => {
  const e = leggiPagamentiNote(
    "102",
    nota(
      ["TOT 1000", "ACC 300 10.01.25", "Op 10.01.2025 10:00:00"],
      ["10/01/25 ACC 300 versato", "Op 11.01.2025 10:00:00"],
      ["SALDO 700 contanti", "pagato bollettino 70,46", "Op 05.03.2025 10:00:00"],
    ),
    null,
    OGGI,
  );
  // il saldo di 700 sta dentro il preventivo (300 + 700 = 1000): coerente, si salva
  assert.deepEqual(
    e.pagamenti.map((p) => [p.tipo, p.importo, p.dove]),
    [
      ["acconto", 300, "cima"],
      ["saldo", 700, "diario"],
    ],
  );
  assert.equal(e.doppioni, 1);
  assert.equal(e.scelte.length, 0);
  assert.equal(e.esclusi, 1);
});

test("diario: decisioni automatiche (oltre il preventivo, doppione con altra data, senza preventivo, preventivo più avanti)", () => {
  const oltre = leggiPagamentiNote(
    "105",
    nota(["PREV 500", "ACC 300 01.01.25", "Op 01.01.2025 10:00:00"], ["ACC 400 contanti", "Op 01.02.2025 10:00:00"]),
    null,
    OGGI,
  );
  assert.deepEqual(
    oltre.scelte.map((p) => [p.importo, p.incluso]),
    [[400, true]],
  );
  assert.match(oltre.scelte[0].motivo, /oltre il preventivo/);
  const doppio = leggiPagamentiNote(
    "106",
    nota(["PREV 500", "ACC 300 01.01.25", "Op 01.01.2025 10:00:00"], ["ACC 300 contanti", "Op 01.03.2025 10:00:00"]),
    null,
    OGGI,
  );
  assert.deepEqual(
    doppio.scelte.map((p) => [p.importo, p.incluso]),
    [[300, false]],
  );
  assert.match(doppio.scelte[0].motivo, /doppione/);
  const senza = leggiPagamentiNote(
    "107",
    nota(["cliente presente", "Op 01.01.2025 10:00:00"], ["ACC 200", "PAGATO 150", "Op 01.02.2025 10:00:00"]),
    null,
    OGGI,
  );
  assert.deepEqual(
    senza.pagamenti.map((p) => p.importo),
    [200],
  ); // l'acconto si salva
  assert.deepEqual(
    senza.scelte.map((p) => [p.importo, p.incluso]),
    [[150, true]],
  ); // il «pagato» anche, ma resta elencato
  assert.ok(senza.problemi.some((p) => /nessun preventivo/.test(p.messaggio)));
  const dopo = leggiPagamentiNote(
    "108",
    nota(["cliente presente", "Op 01.01.2025 10:00:00"], ["PREVENTIVO 900", "ACC 300", "Op 01.02.2025 10:00:00"]),
    null,
    OGGI,
  );
  assert.deepEqual(dopo.preventivi, { principale: 900 });
  assert.deepEqual(
    dopo.pagamenti.map((p) => p.importo),
    [300],
  );
});
