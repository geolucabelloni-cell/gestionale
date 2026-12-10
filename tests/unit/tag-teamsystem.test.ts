import { test } from "node:test";
import assert from "node:assert/strict";
import { classificaTag, leggiFileTag } from "../../src/lib/tag-teamsystem";
import { costruisciModello } from "../../src/lib/teamsystem";

test("tag: codici dello studio, telefoni, etichette libere", () => {
  assert.deepEqual(classificaTag("2770SS"), { tag: "2770ss" });
  assert.deepEqual(classificaTag(" 498 RIP "), { tag: "498rip" });
  assert.deepEqual(classificaTag("1203VES"), { tag: "1203ves" });
  assert.deepEqual(classificaTag('="3331234567"'), { telefono: "393331234567" });
  assert.deepEqual(classificaTag("+393331234567"), { telefono: "393331234567" });
  assert.deepEqual(classificaTag("SOLL.SAN"), { tag: "SOLL.SAN" });
  assert.deepEqual(classificaTag("T/PS/0049"), { tag: "T/PS/0049" });
  assert.equal(classificaTag("  "), null);
});

test("tag: lettura del file esportato da TeamSystem", () => {
  const { righe, errore } = leggiFileTag(
    '﻿Codice anagrafica;Denominazione;Cognome;Nome;Codice fiscale;Tag\r\n10;ROSSI ANNA;ROSSI;ANNA;rssnna90a41z100x;="3331112222",2770SS,DRIVE\r\n',
  );
  assert.equal(errore, undefined);
  assert.deepEqual(righe[0], {
    codice: "10",
    nominativo: "ROSSI ANNA",
    cognome: "ROSSI",
    nome: "ANNA",
    cf: "RSSNNA90A41Z100X",
    tags: ["2770ss", "DRIVE"],
    telefoni: ["393331112222"],
  });
  assert.ok(leggiFileTag("a;b\n1;2").errore);
});

test("tag nell'importazione: per codice anagrafica, per nome, omonimi non assegnati", () => {
  const anagrafiche = [
    { Nome: "BIANCHI LUCA" },
    { Nome: "VERDI ALI", "Codice fiscale": "VRDLAI80A01Z100A" },
    { Nome: "VERDI ALI", "Codice fiscale": "VRDLAI85A01Z100B" },
    { Nome: "NERI SARA" },
  ];
  const esportazione = [{ Codice: "1", Denominazione: "BIANCHI LUCA", Cognome: "BIANCHI", Nome: "LUCA" }];
  const tag = leggiFileTag(
    "Codice anagrafica;Denominazione;Cognome;Nome;Codice fiscale;Tag\n1;BIANCHI LUCA;BIANCHI;LUCA;;100SS\n2;NERI SARA;NERI;SARA;;200SS,3401234567\n3;VERDI ALI;VERDI;ALI;;300SS\n4;VERDI ALI;VERDI;ALI;VRDLAI85A01Z100B;400SS",
  ).righe;
  const m = costruisciModello({ anagrafiche, pratiche: [], documenti: [], impegni: [], movimenti: [], esportazione, tag }, "cognome_nome", "2026-12-10");
  const per = (cf: string | null, nome: string) => m.clienti.find((c) => c.nominativo === nome && (cf === null || c.codice_fiscale === cf))!;
  assert.deepEqual(per(null, "BIANCHI LUCA").tags, ["100ss"]);
  assert.deepEqual(per(null, "NERI SARA").tags, ["200ss"]);
  assert.equal(per(null, "NERI SARA").telefono, "393401234567");
  assert.match(per(null, "NERI SARA").note_generali!, /Codice anagrafica TeamSystem: 2/);
  assert.deepEqual(per("VRDLAI85A01Z100B", "VERDI ALI").tags, ["400ss"]); // omonimo distinto dal codice fiscale
  assert.equal(per("VRDLAI80A01Z100A", "VERDI ALI").tags, undefined);
  assert.deepEqual(
    m.tagSenzaCliente.map((t) => [t.codice, t.motivo]),
    [["3", "più clienti con questo nome"]],
  );
});
