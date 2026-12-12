import { test } from "node:test";
import assert from "node:assert/strict";
import { baseNome, datiDaRicevuta, raggruppaPec, sembraRicevuta, stessoNome, tipoRicevuta } from "../../src/lib/pec/pdf-salvati";

const f = (id: string, nome: string, data = "2026-12-10T10:00:00Z", folder_id = "c1") => ({ id, nome, data, cartella: "PEC / 10DIC26", folder_id });

test("ricevute riconosciute dal nome; invio trovato anche con i nomi tagliati in modo diverso", () => {
  assert.equal(tipoRicevuta("ACCETTAZIONE_RICHIESTA_APPUNTAMENTO.pdf"), "accettazione");
  assert.equal(tipoRicevuta("CONSEGNA_RICHIESTA.pdf"), "consegna");
  assert.equal(tipoRicevuta("Ricevuta_di_avvenuta_consegna_X.pdf"), "consegna");
  assert.equal(tipoRicevuta("RICHIESTA_APPUNTAMENTO.pdf"), null);
  assert.equal(baseNome("CONSEGNA_RICHIESTA_APPUNTAMENTO_URGENTE_Sig.ra_HACHCHADI_.pdf"), "richiesta appuntamento urgente sig ra hachchadi");
  assert.ok(
    stessoNome("ACCETTAZIONE_RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_Sig.ra_HACHCH.pdf", "RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_Sig.ra_HACHCHADI.pdf"),
  );
  assert.ok(!stessoNome("ACCETTAZIONE_ISTANZA.pdf", "ISTANZA_CITTADINANZA.pdf")); // troppo corto per essere sicuri
});

test("raggruppamento: invio con le sue ricevute, ricevute senza invio a parte", () => {
  const r = raggruppaPec([
    f("1", "ACCETTAZIONE_RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_HACHCH.pdf"),
    f("2", "CONSEGNA_RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_HACHCHADI_.pdf"),
    f("3", "RICHIESTA_APPUNTAMENTO_URGENTE_PER_VISTO_FAMILIARE_UE_Sig.ra_HACHCHADI.pdf"),
    f("4", "Passaporto.pdf"),
    f("5", "CONSEGNA_SOLLECITO_ESITO_AUDIZIONE_COMMISSIONE.pdf"),
  ]);
  assert.deepEqual(
    r.invii.map((x) => [x.id, x.ricevute]),
    [["3", ["accettazione", "consegna"]]],
  );
  assert.deepEqual(
    r.altri.map((x) => x.id),
    ["4"],
  );
  assert.deepEqual(
    r.ricevuteSole.map((x) => x.id),
    ["5"],
  );
});

test("contenuto: ricevuta riconosciuta dal testo, con oggetto e destinatario", () => {
  const testo =
    'Ricevuta di avvenuta consegna\nIl giorno 10/12/2026 alle ore 10:15 il messaggio "RICHIESTA APPUNTAMENTO URGENTE" proveniente da "studio@legalmail.it" ed indirizzato a: "consolato.casablanca@cert.esteri.it" è stato consegnato nella casella di destinazione.';
  assert.ok(sembraRicevuta(testo));
  assert.deepEqual(datiDaRicevuta(testo), { oggetto: "RICHIESTA APPUNTAMENTO URGENTE", destinatario: "consolato.casablanca@cert.esteri.it" });
  assert.ok(!sembraRicevuta("Spett.le Consolato, con la presente si chiede un appuntamento."));
});
