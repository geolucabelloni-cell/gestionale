import { test } from "node:test";
import assert from "node:assert/strict";
import { esportaTabelle } from "../../src/lib/esporta-dati";

/** Database finto: una tabella non esiste ancora (aggiornamento non eseguito), le altre hanno una riga. */
function dbFinto(mancante: string, altroErrore?: string) {
  return {
    from(tabella: string) {
      const risposta =
        tabella === mancante
          ? { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${tabella}' in the schema cache` } }
          : tabella === altroErrore
            ? { data: null, error: { code: "57014", message: "timeout" } }
            : { data: [{ id: "1", search_text: "x" }], error: null };
      const q = { select: () => q, order: () => q, range: () => Promise.resolve(risposta), eq: () => q, or: () => q };
      return q;
    },
  };
}

test("backup: una tabella mancante non blocca la copia delle altre", async () => {
  const file: Record<string, string> = {};
  const conteggi = await esportaTabelle(dbFinto("pec_messaggi") as never, null, (n, csv) => (file[n] = csv));
  assert.ok(conteggi.includes("pec_messaggi.csv: tabella non presente nel database (manca un aggiornamento)"));
  assert.ok(file["clienti.csv"]?.length);
  assert.ok(!("pec_messaggi.csv" in file));
  assert.ok(!file["clienti.csv"].includes("search_text"));
});

test("backup: gli altri errori fermano la copia (meglio saperlo che avere un backup incompleto)", async () => {
  await assert.rejects(
    esportaTabelle(dbFinto("nessuna", "clients") as never, null, () => {}),
    /clients: timeout/,
  );
});
