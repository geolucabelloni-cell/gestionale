import { test } from "node:test";
import assert from "node:assert/strict";
import { indizi, leggiMessaggio, oggettoOriginale } from "@/lib/pec/busta";
import { cifra, decifra } from "@/lib/cifratura";
import { costruisciInviata, costruisciPec, costruisciRicevuta } from "../supporto/pec.mjs";

test("PEC ricevuta: si legge il messaggio originale dentro la busta, con gli allegati", async () => {
  const raw = await costruisciPec({
    da: "commissione.prova@pec.interno.it",
    a: "studio@pec.test",
    oggetto: "CONVOCAZIONE AUDIZIONE - ROSSI Mario - CUI 0ABC12D",
    testo: "Si comunica la convocazione per il giorno 12/03/2027.",
    allegati: [{ filename: "convocazione.pdf", content: Buffer.from("%PDF-1.4 prova") }],
    messageId: "orig-1@pec.interno.it",
  });
  const m = await leggiMessaggio(raw);
  assert.equal(m.tipo, "posta-certificata");
  assert.equal(m.mittente, "commissione.prova@pec.interno.it");
  assert.equal(m.oggetto, "CONVOCAZIONE AUDIZIONE - ROSSI Mario - CUI 0ABC12D");
  assert.match(m.testo, /12\/03\/2027/);
  assert.deepEqual(m.allegati.map((a) => a.nome), ["convocazione.pdf"]); // niente daticert/postacert
  assert.equal(m.allegati[0].contenuto.toString(), "%PDF-1.4 prova");
});

test("ricevute: tipo e riferimento al messaggio inviato", async () => {
  for (const tipo of ["accettazione", "avvenuta-consegna", "errore-consegna"]) {
    const raw = await costruisciRicevuta({ tipo, riferimento: "inviata-42@pec.test", da: "studio@pec.test", a: "questura@pec.test", oggetto: "SOLLECITO ESITO - ROSSI Mario" });
    const m = await leggiMessaggio(raw);
    assert.equal(m.tipo, tipo);
    assert.equal(m.riferimento, "inviata-42@pec.test");
    assert.equal(m.oggetto, "SOLLECITO ESITO - ROSSI Mario");
  }
});

test("posta inviata: è un nostro invio", async () => {
  const raw = await costruisciInviata({ da: "studio@pec.test", a: "questura@pec.test", oggetto: "SOLLECITO", testo: "Saluti\n--\n2770ss", messageId: "mio-1@pec.test" });
  const m = await leggiMessaggio(raw, true);
  assert.equal(m.tipo, "inviata");
  assert.equal(m.messageId, "mio-1@pec.test");
  assert.deepEqual(m.destinatari, ["questura@pec.test"]);
});

test("indizi per riconoscere il cliente", () => {
  const t = "SOLLECITO ESITO AUDIZIONE -- ROSSI Mario - CUI 064YL3M VESTANET AG0021001\nCF RSSMRA80A01F205X\n--\n2770ss\nStudio";
  assert.deepEqual(indizi(t), { tag: ["2770ss"], cui: ["064YL3M"], codiciFiscali: ["RSSMRA80A01F205X"], vestanet: ["AG0021001"] });
  assert.deepEqual(indizi("Tel 3454484526, prot. 12345").tag, []);
  assert.equal(oggettoOriginale("CONSEGNA: SOLLECITO ESITO"), "SOLLECITO ESITO");
});

test("cifratura dei segreti: andata e ritorno, e manomissione rilevata", () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "chiave-di-prova";
  const c = cifra("password-pec-segreta");
  assert.ok(!c.includes("password-pec-segreta"));
  assert.equal(decifra(c), "password-pec-segreta");
  const parti = c.split(".");
  parti[3] = Buffer.from("altro testo").toString("base64");
  assert.throws(() => decifra(parti.join(".")));
});
