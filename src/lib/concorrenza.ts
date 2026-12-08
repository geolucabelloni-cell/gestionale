import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * Modifiche contemporanee alla stessa scheda.
 *
 * Il modulo invia, oltre ai nuovi valori:
 *  - "versione": la data di ultima modifica della scheda quando è stata aperta;
 *  - "originale": i valori del modulo al momento dell'apertura.
 * Se nel frattempo un collega ha salvato, si confrontano i tre stati:
 *  - campi cambiati solo da me o solo dal collega → si uniscono, nessuno perde nulla;
 *  - stesso campo cambiato da entrambi in modo diverso → ci si ferma e si chiede cosa fare
 *    (a meno che l'utente scelga «Salva comunque i miei valori», campo "sovrascrivi").
 */

type Tabella = "clients" | "cases" | "appointments" | "opportunita";
type Riga = Record<string, unknown>;

export type EsitoVersione = { errore?: string; conflitto?: boolean; unito?: boolean };

/** Ricostruisce il modulo com'era all'apertura (inviato come JSON di coppie nome/valore). */
export function moduloOriginale(f: FormData): FormData | null {
  const s = f.get("originale");
  if (typeof s !== "string" || !s) return null;
  try {
    const coppie = JSON.parse(s) as unknown;
    if (!Array.isArray(coppie)) return null;
    const o = new FormData();
    for (const c of coppie) if (Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string") o.append(c[0], c[1]);
    return o;
  } catch {
    return null;
  }
}

/** Confronto tollerante: vuoto = null, date-ora confrontate come istante, liste come JSON. */
export function normalizza(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return JSON.stringify(v);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return String(t);
  }
  return String(v);
}

/** Decide cosa salvare. Funzione pura: è quella verificata dai test. */
export function unisciModifiche(mie: Riga, originale: Riga, attuale: Riga, sovrascrivi = false) {
  const cambiateDaMe = Object.keys(mie).filter((k) => normalizza(mie[k]) !== normalizza(originale[k]));
  const inConflitto = cambiateDaMe.filter((k) => normalizza(attuale[k]) !== normalizza(originale[k]) && normalizza(attuale[k]) !== normalizza(mie[k]));
  const daSalvare: Riga = {};
  for (const k of cambiateDaMe) daSalvare[k] = mie[k];
  return { daSalvare, inConflitto: sovrascrivi ? [] : inConflitto };
}

const mostra = (v: unknown) => {
  const n = Array.isArray(v) ? v.join(", ") : v;
  if (typeof n === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(n)) return "un'altra scelta";
  if (typeof n === "boolean") return n ? "«sì»" : "«no»";
  return n === null || n === undefined || n === "" ? "vuoto" : `«${String(n).slice(0, 60)}»`;
};

export async function aggiornaConVersione(opz: {
  db: SupabaseClient<Database>;
  tabella: Tabella;
  id: string;
  dati: Riga;
  f: FormData;
  /** Ricalcola i dati dal modulo originale con le stesse regole usate per i dati nuovi. */
  calcolaOriginale: (o: FormData) => Riga | null;
  etichette: Record<string, string>;
}): Promise<EsitoVersione> {
  const { db, tabella, id, dati, f } = opz;
  const versione = typeof f.get("versione") === "string" ? String(f.get("versione")) : "";
  // le tre tabelle hanno id e updated_at: per il tipo basta una di esse
  const tab = () => db.from(tabella as "clients");

  if (!versione) {
    // modulo senza versione (vecchia pagina aperta prima dell'aggiornamento): salvataggio semplice
    const { error } = await tab().update(dati as never).eq("id", id);
    return error ? { errore: error.message } : {};
  }

  const { data: ok, error } = await tab().update(dati as never).eq("id", id).eq("updated_at", versione).select("id");
  if (error) return { errore: error.message };
  if (ok?.length) return {};

  // qualcuno ha salvato nel frattempo
  for (let tentativo = 0; tentativo < 3; tentativo++) {
    const { data: corr } = await tab().select([...Object.keys(dati), "updated_at"].join(",")).eq("id", id).maybeSingle();
    const attuale = corr as unknown as Riga | null;
    if (!attuale) return { errore: "Questa scheda non esiste più o non è più accessibile: forse un collega l'ha eliminata." };

    const o = moduloOriginale(f);
    const originale = o ? opz.calcolaOriginale(o) : null;
    if (!originale) return { errore: "Un collega ha modificato questa scheda mentre la stavi compilando. Ricarica la pagina per vedere i dati aggiornati.", conflitto: false };

    const { daSalvare, inConflitto } = unisciModifiche(dati, originale, attuale, f.get("sovrascrivi") === "1");
    if (inConflitto.length) {
      const elenco = inConflitto.map((k) => `${opz.etichette[k] ?? k} (ora è ${mostra(attuale[k])}, tu hai scritto ${mostra(dati[k])})`).join("; ");
      return {
        errore: `Mentre lavoravi, un collega ha modificato gli stessi campi: ${elenco}. Puoi ricaricare la pagina per vedere i suoi dati, oppure salvare comunque i tuoi valori (gli altri campi cambiati dal collega restano).`,
        conflitto: true,
      };
    }
    if (!Object.keys(daSalvare).length) return { unito: true };
    const { data: ok2, error: e2 } = await tab()
      .update(daSalvare as never)
      .eq("id", id)
      .eq("updated_at", String(attuale.updated_at))
      .select("id");
    if (e2) return { errore: e2.message };
    if (ok2?.length) return { unito: true };
    // un altro salvataggio è arrivato proprio ora: si ripete il confronto
  }
  return { errore: "Questa scheda viene modificata proprio ora da un collega: riprova tra qualche secondo." };
}
