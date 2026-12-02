import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** Parole da cercare: senza caratteri jolly, massimo 6 parole. */
export function paroleRicerca(q: string) {
  return q
    .toLowerCase()
    .replace(/[%_\\]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[#+]/, "").trim()) // "#2345ss" o "+39..." funzionano come "2345ss" / "39..."
    .filter(Boolean)
    .slice(0, 6);
}

/**
 * Query dei clienti: con un testo cerca in anagrafica, etichette, pratiche e (facoltativo) diario;
 * senza testo restituisce tutti i clienti visibili. Sempre nel rispetto dei permessi dell'utente.
 */
export function queryClienti(db: SupabaseClient<Database>, q: string, nelDiario = true) {
  const parole = paroleRicerca(q);
  return parole.length ? db.rpc("cerca_clienti", { termini: parole, nel_diario: nelDiario }) : db.from("clients");
}
