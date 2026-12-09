import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { aCsv } from "@/lib/csv";

/** Tabelle esportate nel backup: nome del file → tabella. */
export const TABELLE_BACKUP: [string, string][] = [
  ["sedi", "offices"],
  ["utenti", "profiles"],
  ["clienti", "clients"],
  ["diario_note", "client_notes"],
  ["pratiche", "cases"],
  ["pratiche_checklist", "case_checklist"],
  ["cartelle", "folders"],
  ["documenti_elenco", "documents"],
  ["pagamenti", "payments"],
  ["appuntamenti", "appointments"],
  ["attivita", "tasks"],
  ["whatsapp_messaggi", "whatsapp_messages"],
  ["pec_messaggi", "pec_messaggi"],
  ["pec_solleciti", "pec_solleciti"],
  ["modelli_documento", "document_templates"],
  ["modelli_checklist", "checklist_templates"],
  ["registro_attivita", "audit_log"],
];
const BLOCCO = 1000;

/**
 * Legge tutte le tabelle e le passa, una alla volta, come CSV.
 * Con il client dell'utente rispetta i suoi permessi; con quello di servizio legge tutto.
 * `sede` limita l'esportazione a una sede (null = tutta la rete).
 */
export async function esportaTabelle(db: SupabaseClient<Database>, sede: string | null, aggiungi: (nomeFile: string, csv: string) => void) {
  const conteggi: string[] = [];
  for (const [file, tabella] of TABELLE_BACKUP) {
    const righe: Record<string, unknown>[] = [];
    for (let da = 0; ; da += BLOCCO) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q = (db.from(tabella as any) as any).select("*").order("id").range(da, da + BLOCCO - 1); // ordine fisso: pagine senza buchi né doppioni
      if (sede) q = tabella === "offices" ? q.eq("id", sede) : ["document_templates", "checklist_templates"].includes(tabella) ? q.or(`office_id.is.null,office_id.eq.${sede}`) : q.eq("office_id", sede);
      const { data, error } = await q;
      if (error) throw new Error(`${tabella}: ${error.message}`);
      righe.push(...(data as Record<string, unknown>[]));
      if (data.length < BLOCCO) break;
    }
    for (const r of righe) delete r.search_text; // campo tecnico
    aggiungi(`${file}.csv`, aCsv(righe));
    conteggi.push(`${file}.csv: ${righe.length} righe`);
  }
  return conteggi;
}
