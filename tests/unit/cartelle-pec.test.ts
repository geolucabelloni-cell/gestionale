import { test } from "node:test";
import assert from "node:assert/strict";
import { dataDaNomeCartella, isDocumentoPec, nomeCartellaData, nomeFilePec } from "../../src/lib/cartelle-pec";

test("cartelle PEC: data nel formato di TeamSystem (10OTT25)", () => {
  assert.equal(nomeCartellaData("2025-10-10"), "10OTT25");
  assert.equal(nomeCartellaData("2026-01-08"), "08GEN26");
  assert.equal(nomeCartellaData("2026-12-09T23:30:00Z"), "10DIC26"); // giorno italiano, non UTC
  assert.equal(dataDaNomeCartella("10OTT25"), "2025-10-10");
  assert.equal(dataDaNomeCartella("19MAG2025"), "2025-05-19");
  assert.equal(dataDaNomeCartella("25OTT 25"), "2025-10-25");
  assert.equal(dataDaNomeCartella("procura"), null);
  assert.equal(dataDaNomeCartella("210725"), null);
});

test("cartelle PEC: riconoscere PEC e ricevute del backup", () => {
  assert.ok(isDocumentoPec("Ricevuta_di_accettazione_GASHI.pdf"));
  assert.ok(isDocumentoPec("postacert.eml"));
  assert.ok(isDocumentoPec("PEC_sollecito_questura.pdf"));
  assert.ok(isDocumentoPec("documento.pdf", "Invio PEC Prefettura"));
  assert.ok(!isDocumentoPec("PASSAPORTO_GASHI.pdf"));
  assert.ok(!isDocumentoPec("specchio.jpg"));
  assert.equal(nomeFilePec("Consegna", "SOLLECITO: ROSSI/ANNA"), "Consegna - SOLLECITO ROSSI ANNA.eml");
});
