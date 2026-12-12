import { test } from "node:test";
import assert from "node:assert/strict";
import { adattaPec } from "../../src/lib/pec/modello";

const vecchio = { nome: "Mahmoud Mohamed", cognome: "Soliman", codice_fiscale: "SLMMMD90A01Z336X", tags: ["2770ss", "importato"] };
const nuovo = { nome: "Fatima", cognome: "Zahrani", codice_fiscale: "ZHRFTM91B41Z330Y", tags: ["1520ss"] };

test("PEC come modello: nome, cognome, codice fiscale e tag del nuovo cliente, nello stesso stile", () => {
  const r = adattaPec(
    "SOLLECITO ESITO AUDIZIONE -- SOLIMAN Mahmoud Mohamed -- CF SLMMMD90A01Z336X\nIl sig. Soliman Mahmoud Mohamed (rif. 2770 SS) attende l'esito.\nStudio IOSTRANIERO 2770ss",
    vecchio,
    nuovo,
  );
  assert.equal(
    r.testo,
    "SOLLECITO ESITO AUDIZIONE -- ZAHRANI Fatima -- CF ZHRFTM91B41Z330Y\nIl sig. Zahrani Fatima (rif. 1520SS) attende l'esito.\nStudio IOSTRANIERO 1520ss",
  );
  assert.ok(r.sostituzioni >= 5);
  assert.deepEqual(r.daControllare, []);
});

test("PEC come modello: segnala quello che non può sostituire con sicurezza", () => {
  const r = adattaPec("Rif. CUI 064YL3M, Vestanet MI0059655, prot. n. 1234 del 12/03/2025", vecchio, { ...nuovo, codice_fiscale: null, tags: [] });
  assert.deepEqual(r.daControllare, ["CUI", "numero Vestanet", "numero di protocollo", "date"]);
  const senza = adattaPec("CF SLMMMD90A01Z336X rif 2770SS", vecchio, { ...nuovo, codice_fiscale: null, tags: [] });
  assert.equal(senza.testo, "CF [CODICE FISCALE] rif [TAG]");
  assert.ok(senza.daControllare.includes("dati mancanti tra parentesi quadre"));
});

test("PEC come modello: parole che contengono il nome non vengono toccate", () => {
  const r = adattaPec(
    "Ali Ahmed, alias, Alibaba",
    { nome: "Ali", cognome: "Ahmed", codice_fiscale: null, tags: [] },
    { nome: "Omar", cognome: "Kone", codice_fiscale: null, tags: [] },
  );
  assert.equal(r.testo, "Omar Kone, alias, Alibaba");
});

test("familiari citati nel modello (non il cliente): da controllare", () => {
  const nuova = { nome: "Hafssa", cognome: "Hachchadi", codice_fiscale: null, tags: [] };
  const r = adattaPec("La Sig.ra HACHCHADI Hafssa e il sig. ABDULMONIM ABKAR ALI, coniugi.", null, nuova);
  assert.deepEqual(r.daControllare, ["altre persone citate (ABDULMONIM ABKAR ALI)"]);
  assert.deepEqual(adattaPec("La Sig.ra HACHCHADI Hafssa chiede.", null, nuova).daControllare, []);
});
