import { test } from "node:test";
import assert from "node:assert/strict";
import { leggiPecDaTesto } from "../../src/lib/pec/da-testo";

test("PEC stampata: intestazione Da/Inviato/A/Oggetto/Allegati e testo", () => {
  const r = leggiPecDaTesto(
    [
      'Da: "studio04@legalmail.it" <studio04@legalmail.it>',
      "Inviato: lunedì 7 settembre 2026 10:15 (UTC+01:00)",
      "A: protocollo.commissione@pec.interno.it",
      "Oggetto: SOLLECITO ESITO AUDIZIONE 7/9/2026 -- ROSSI",
      "Mario Luigi - CUI 064YL3M VESTANET MI0059655",
      "Allegati: procura_firmata.pdf, documento_1 (2).pdf, passaporto.pdf,",
      "permesso_fronte-2.pdf",
      "Spett.le Commissione Territoriale,",
      "con la presente si sollecita l'esito dell'audizione del 7/9/26.",
      "",
      "Distinti saluti",
    ].join("\n"),
  );
  assert.equal(r.mittente, "studio04@legalmail.it");
  assert.equal(r.destinatario, "protocollo.commissione@pec.interno.it");
  assert.equal(r.oggetto, "SOLLECITO ESITO AUDIZIONE 7/9/2026 -- ROSSI Mario Luigi - CUI 064YL3M VESTANET MI0059655");
  assert.equal(r.testo, "Spett.le Commissione Territoriale,\ncon la presente si sollecita l'esito dell'audizione del 7/9/26.\n\nDistinti saluti");
});

test("testo senza intestazione: tutto diventa testo", () => {
  const r = leggiPecDaTesto("Spett.le Questura,\nsi chiede...");
  assert.deepEqual(r, { mittente: null, destinatario: null, oggetto: "", testo: "Spett.le Questura,\nsi chiede..." });
});

test("PDF senza a capo: intestazioni e testo separati lo stesso", () => {
  const r = leggiPecDaTesto(
    "Da: studio@pec.test A: consolato@cert.esteri.it Oggetto: RICHIESTA APPUNTAMENTO URGENTE Spett.le Consolato, si chiede un appuntamento.",
  );
  assert.equal(r.destinatario, "consolato@cert.esteri.it");
  assert.equal(r.oggetto, "RICHIESTA APPUNTAMENTO URGENTE");
  assert.equal(r.testo, "Spett.le Consolato, si chiede un appuntamento.");
});
