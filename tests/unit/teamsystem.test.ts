import { test } from "node:test";
import assert from "node:assert/strict";
import { abbinaDocumento, cfCognome, cfNome, chiaveNome, costruisciModello, dividiAnnotazioni, isRicevutaPec, leggiPercorsoDocumento, separaNome } from "@/lib/teamsystem";

test("chiave del nome indipendente da ordine, maiuscole e accenti", () => {
  assert.equal(chiaveNome("GASHI ARDIONIS"), chiaveNome("Ardionis  Gashi"));
  assert.equal(chiaveNome("José Rodríguez"), chiaveNome("RODRIGUEZ JOSE"));
});

test("lettere del codice fiscale", () => {
  assert.equal(cfCognome("Rossi"), "RSS");
  assert.equal(cfNome("Mario"), "MRA");
  assert.equal(cfNome("Gianfranco"), "GFR"); // regola delle 4 consonanti
  assert.equal(cfCognome("Fo"), "FOX");
});

test("cognome e nome dal codice fiscale, qualunque sia l'ordine", () => {
  assert.deepEqual(separaNome("ROSSI MARIO", "RSSMRA80A01F205X", "nome_cognome"), { cognome: "Rossi", nome: "Mario", daCodiceFiscale: true });
  assert.deepEqual(separaNome("Mario Rossi", "RSSMRA80A01F205X", "cognome_nome"), { cognome: "Rossi", nome: "Mario", daCodiceFiscale: true });
  assert.deepEqual(separaNome("DE LUCA MARIA GRAZIA", "DLCMGR85B41F205X", "cognome_nome"), { cognome: "De Luca", nome: "Maria Grazia", daCodiceFiscale: true });
  // senza codice fiscale: ordine scelto
  assert.deepEqual(separaNome("GASHI ARDIONIS", null, "cognome_nome"), { cognome: "Gashi", nome: "Ardionis", daCodiceFiscale: false });
  assert.deepEqual(separaNome("Noureddine Aabdou", null, "nome_cognome"), { cognome: "Aabdou", nome: "Noureddine", daCodiceFiscale: false });
});

test("annotazioni divise in note datate", () => {
  const n = dividiAnnotazioni("Premessa senza data\n14.01.22 APERTURA PRATICA €800\ncontinua la nota\n03/02/2022 - consegnati documenti\n01.01.70 data fittizia", "2021-01-14");
  assert.deepEqual(n, [
    { data: "2021-01-14", testo: "Premessa senza data" },
    { data: "2022-01-14", testo: "APERTURA PRATICA €800\ncontinua la nota" },
    { data: "2022-02-03", testo: "consegnati documenti\n01.01.70 data fittizia" },
  ]);
  assert.deepEqual(dividiAnnotazioni("", null), []);
  // una data impossibile non blocca: la riga resta attaccata alla nota precedente
  assert.deepEqual(dividiAnnotazioni("10.06.23 primo\n31.06.23 data sbagliata", null), [{ data: "2023-06-10", testo: "primo\n31.06.23 data sbagliata" }]);
});

test("percorsi dei documenti e ricevute PEC", () => {
  assert.deepEqual(leggiPercorsoDocumento("2375/documenti/97/1782_PASSAPORTO_ADHAM_ABDELKAWI.pdf"), { cartella: "97", codice: "1782", nome: "PASSAPORTO_ADHAM_ABDELKAWI.pdf" });
  assert.equal(leggiPercorsoDocumento("2375/dati/Anagrafiche.csv"), null);
  for (const r of ["Ricevuta_di_accettazione_ATTIA.pdf", "consegna_ADHAM_1.pdf", "accettazione_433RIP.pdf", "ACC_433RIP.pdf", "Ricevuta_di_avvenuta_consegna_1_2.pdf"]) assert.ok(isRicevutaPec(r), r);
  for (const r of ["PEC_433RIP_3.pdf", "PASSAPORTO.pdf", "UNILAV_DENUNCIA_RAPPORTO_DI_LAVORO.pdf", "DOC_OSPITANTE.pdf"]) assert.ok(!isRicevutaPec(r), r);
});

test("modello completo: clienti, pratiche, note, impegni, pagamenti, documenti", () => {
  const m = costruisciModello(
    {
      anagrafiche: [
        { Nome: "GASHI ARDIONIS", "Codice fiscale": "GSHRNS90A01Z100X", Cellulare: "", "Cellulare(1)": "333 1234567", Annotazioni: "05.01.21 primo contatto" },
        { Nome: " ", Annotazioni: "senza nome" },
      ],
      pratiche: [{ "Codice pratica": "903", Clienti: "GASHI ARDIONIS", "Data apertura": "14/01/2021", Stato: "Aperta", Oggetto: "Sanatoria 2020", Tipologia: "Immigrazione", "Valore(€)": "0.00", Annotazioni: "14.01.22 APERTURA PRATICA €800" }],
      documenti: [{ "Codice documento": "1782", "Codice pratica": "903", Titolo: "Passaporto", Data: "01/01/1970" }],
      impegni: [
        { "Codice pratica": "903", Oggetto: "Inserire Carta identità", Data: "30/07/2023", Ora: "09:00", Impegno: "Adempimento", Stato: "Non evaso" },
        { "Codice pratica": "", Clienti: "Noureddine Aabdou", Oggetto: "Udienza", Data: "01/08/2023", Ora: "9:30", Impegno: "Udienza", Stato: "Evaso" },
      ],
      movimenti: [
        { "Codice pratica": "903", Descrizione: "acconto", Data: "15/03/2024", "Importo pagamento(€)": "150.00", "Modo pagamento": "Contanti", Tipologia: "Incasso" },
        { "Codice pratica": "903", Descrizione: "zero", Data: "15/03/2024", "Importo pagamento(€)": "0.00", Tipologia: "Incasso" },
      ],
    },
    "cognome_nome",
    "2026-12-03",
  );
  const gashi = m.clienti.find((c) => c.cognome === "Gashi")!;
  assert.equal(gashi.nome, "Ardionis");
  assert.equal(gashi.telefono, "393331234567");
  assert.equal(m.clienti.find((c) => c.nominativo === "Noureddine Aabdou")?.soloDaPratiche, true);
  assert.equal(m.pratiche[0].tipo, "Sanatoria 2020");
  assert.equal(m.pratiche[0].compenso, null);
  assert.deepEqual(m.note.map((n) => [n.data, n.testo]), [
    ["2021-01-05", "primo contatto"],
    ["2022-01-14", "[Sanatoria 2020] APERTURA PRATICA €800"],
  ]);
  assert.equal(m.impegni[0].tipo, "attivita");
  assert.equal(m.impegni[1].tipo, "appuntamento");
  assert.equal(m.impegni[1].ora, "09:30");
  assert.equal(m.impegni[1].fatto, true);
  assert.equal(m.pagamenti.length, 1);
  assert.equal(m.pagamenti[0].metodo, "contanti");
  assert.ok(m.avvisi.some((a) => a.includes("senza nome")));

  const perCodice = new Map(m.pratiche.map((p) => [p.codice, p]));
  assert.deepEqual(abbinaDocumento(m, "2375/documenti/903/1782_PASSAPORTO.pdf", perCodice), {
    cartella: "903",
    codice: "1782",
    nome: "PASSAPORTO.pdf",
    codicePratica: "903",
    chiaveCliente: gashi.chiave,
    titolo: "Passaporto",
    data: null,
  });
  // documento non in elenco: si usa il numero della cartella
  assert.equal(abbinaDocumento(m, "2375/documenti/903/9999_altro.pdf", perCodice)?.chiaveCliente, gashi.chiave);
  assert.equal(abbinaDocumento(m, "2375/documenti/555/9998_orfano.pdf", perCodice)?.chiaveCliente, null);
});

import { cartellaDaNome, documentoDiIdentita, somiglianzaNomi } from "@/lib/teamsystem";

test("smistamento dei documenti dal nome del file", () => {
  const casi: [string, string | null][] = [
    ["PASSAPORTO_ADHAM_ABDELKAWI.pdf", "Documenti di identità"],
    ["PS_RICHIESTA_ASILO_SCADUTO.pdf", "Permesso di soggiorno"],
    ["UNILAV_DENUNCIA_RAPPORTO_DI_LAVORO.pdf", "Lavoro e reddito"],
    ["F24_500EURO.pdf", "Lavoro e reddito"],
    ["ATTESTATO_DI_IDONEITA_ABITATIVA.pdf", "Pratiche e istanze"],
    ["DECRETO_DI_CITAZIONE_A_GIUDIZIO.pdf", "Pratiche e istanze"],
    ["Ricevuta_di_accettazione_ATTIA.pdf", "Pratiche e istanze"],
    ["_1_atto_di_nascita_del_signor_avo_italiano_", "Famiglia"],
    ["DOC_OSPITANTE.pdf", "Pratiche e istanze"],
    ["scansione_0012.pdf", null],
  ];
  for (const [nome, atteso] of casi) assert.equal(cartellaDaNome(nome), atteso, nome);
  assert.equal(cartellaDaNome("scan.pdf", "Busta paga marzo"), "Lavoro e reddito"); // il titolo conta
});

test("documenti da cui leggere i dati anagrafici", () => {
  assert.ok(documentoDiIdentita("PASSAPORTO_ADHAM.pdf"));
  assert.ok(documentoDiIdentita("permesso_soggiorno.jpg"));
  assert.ok(!documentoDiIdentita("PASSAPORTO_ADHAM.docx"));
  assert.ok(!documentoDiIdentita("contratto.pdf"));
});

test("nomi simili e omonimi", () => {
  assert.ok(somiglianzaNomi("ardionis gashi", "ardionis gasci") >= 0.85); // refuso
  assert.ok(somiglianzaNomi("ali mohamed", "ali hassan mohamed") >= 0.9); // secondo nome
  assert.ok(somiglianzaNomi("mario rossi", "luca bianchi") < 0.5);

  const m = costruisciModello(
    {
      anagrafiche: [
        { Nome: "ROSSI MARIO", "Codice fiscale": "RSSMRA80A01F205X" },
        { Nome: "ROSSI MARIO", "Codice fiscale": "RSSMRA92B10H501Y" }, // omonimo: persona diversa
        { Nome: "ROSSI MARIO", "Codice fiscale": "RSSMRA80A01F205X" }, // doppione vero
        { Nome: "GASHI ARDIONIS" },
      ],
      pratiche: [
        { "Codice pratica": "1", Clienti: "Rossi Mario", Oggetto: "Rinnovo" },
        { "Codice pratica": "2", Clienti: "GASCI ARDIONIS", Oggetto: "Sanatoria" },
        { "Codice pratica": "3", Clienti: "Nuovo Cliente", Oggetto: "Asilo" },
        { "Codice pratica": "4", Clienti: "X", Stato: "SOLO CONSULENZA", Oggetto: "Consulenza" },
      ],
      documenti: [],
      impegni: [],
      movimenti: [],
      esportazione: [{ Codice: "3004", Denominazione: "GASHI ARDIONIS", Cognome: "GASHI", Nome: "ARDIONIS", Sesso: "M", "C.F.": "", "Tipo documento": "Passaporto", "Numero documento": "AB123" }],
    },
    "nome_cognome",
    "2026-12-03",
  );
  const rossi = m.clienti.filter((c) => c.cognome === "Rossi");
  assert.equal(rossi.length, 2); // due persone, il doppione è unito
  const dubbioRossi = m.dubbi.find((d) => d.base === "mario rossi")!;
  assert.equal(dubbioRossi.motivo, "omonimi");
  assert.equal(dubbioRossi.candidati.length, 2);
  const dubbioGashi = m.dubbi.find((d) => d.base === "ardionis gasci")!;
  assert.equal(dubbioGashi.motivo, "simile");
  assert.equal(dubbioGashi.suggerito, "ardionis gashi");
  assert.equal(m.pratiche.find((p) => p.codice === "2")!.chiaveCliente, "ardionis gashi"); // abbinata al suggerito
  assert.ok(!m.dubbi.some((d) => d.base === "cliente nuovo")); // nome mai visto: nuovo cliente, nessun dubbio
  const gashi = m.clienti.find((c) => c.chiave === "ardionis gashi")!;
  assert.deepEqual([gashi.cognome, gashi.nome, gashi.sesso, gashi.passaporto_numero], ["Gashi", "Ardionis", "M", "AB123"]);
  assert.match(gashi.note_generali!, /Codice anagrafica TeamSystem: 3004/);
  const consulenza = m.pratiche.find((p) => p.codice === "4")!;
  assert.equal(consulenza.stato, "archiviata");
  assert.match(consulenza.descrizione!, /Stato TeamSystem: SOLO CONSULENZA/);

  // decisione dell'operatore: la pratica 2 è di un cliente nuovo
  const m2 = costruisciModello(
    { anagrafiche: [{ Nome: "GASHI ARDIONIS" }], pratiche: [{ "Codice pratica": "2", Clienti: "GASCI ARDIONIS" }], documenti: [], impegni: [], movimenti: [] },
    "cognome_nome",
    "2026-12-03",
    { "ardionis gasci": "nuovo" },
  );
  assert.equal(m2.pratiche[0].chiaveCliente, "ardionis gasci");
  assert.equal(m2.clienti.length, 2);
});
