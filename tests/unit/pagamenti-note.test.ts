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
  assert.equal(e.daVerificare.length, 0);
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
  assert.equal(e.daVerificare.length, 0);
  assert.equal(e.esclusi, 1);
});

test("diario: oltre il preventivo o senza preventivo → da verificare, con il motivo", () => {
  const oltre = leggiPagamentiNote(
    "105",
    nota(["PREV 500", "ACC 300 01.01.25", "Op 01.01.2025 10:00:00"], ["ACC 400 contanti", "Op 01.02.2025 10:00:00"]),
    null,
    OGGI,
  );
  assert.deepEqual(
    oltre.daVerificare.map((p) => [p.importo, p.motivo]),
    [[400, "supererebbe il preventivo (300 € già pagati su 500 €)"]],
  );
  const senza = leggiPagamentiNote("106", nota(["cliente presente", "Op 01.01.2025 10:00:00"], ["ACC 200", "Op 01.02.2025 10:00:00"]), null, OGGI);
  assert.deepEqual(
    senza.daVerificare.map((p) => [p.importo, p.motivo]),
    [[200, "nessun preventivo in cima per questa voce"]],
  );
});

test("importi scritti in modi diversi e cose da far controllare", () => {
  const e = leggiPagamentiNote(
    "103",
    nota(["PREVENTIVO: € 1.500,00", "ACC €500", "ACC 500/1100", "ACC 20013/3/26 contanti", "acc 8.000 euro", "ACC 300 01.01.2030", "Op 01.03.2026 10:00:00"]),
    null,
    OGGI,
  );
  assert.equal(e.preventivi.principale, 1500);
  // 500, 500 (su 1100); la data scritta male non diventa 20.013 €; 8.000 € va verificato; 300 nel futuro va segnalato
  assert.deepEqual(
    e.pagamenti.map((p) => p.importo),
    [500, 500, 300],
  );
  assert.deepEqual(
    e.daVerificare.map((p) => p.importo),
    [8000],
  );
  assert.ok(e.problemi.some((p) => /molto alto/.test(p.messaggio)));
  assert.ok(e.problemi.some((p) => /futuro/.test(p.messaggio)));
});

test("niente preventivo da date o numeri piccoli; acconti senza preventivo segnalati", () => {
  const e = leggiPagamentiNote("104", nota(["12/04/21 cliente presente, serve art. 10", "ACC 250 contanti", "Op 12.04.2021 10:00:00"]), null, OGGI);
  assert.deepEqual(e.preventivi, {});
  assert.equal(e.pagamenti[0].importo, 250);
  assert.equal(e.pagamenti[0].data, "2021-04-12"); // data della firma del blocco
  assert.ok(e.problemi.some((p) => /nessun preventivo/.test(p.messaggio)));
});
