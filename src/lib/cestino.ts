import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { BUCKET } from "@/lib/documenti";
import { BUCKET_BACKUP } from "@/lib/backup-notturno";

export const GIORNI_CESTINO = 30;
type Db = SupabaseClient<Database>;

/** Rimuove i file; restituisce false se lo Storage non ha confermato (si riproverà la notte dopo). */
async function rimuoviFile(admin: Db, percorsi: string[]) {
  for (let i = 0; i < percorsi.length; i += 100) {
    const r = await admin.storage.from(BUCKET).remove(percorsi.slice(i, i + 100));
    if (r.error) {
      console.error("Svuota cestino: file non rimossi", r.error.message);
      return false;
    }
    // anche la copia nel backup: dopo i 30 giorni del cestino il documento va cancellato davvero
    await admin.storage.from(BUCKET_BACKUP).remove(percorsi.slice(i, i + 100));
  }
  return true;
}

/**
 * Cancella definitivamente ciò che è nel cestino da più di 30 giorni:
 * clienti (con tutto il loro contenuto e i file), pratiche, documenti.
 * Va chiamata con il client di servizio.
 */
export async function svuotaCestino(admin: Db, adesso = new Date(), massimo = 2000) {
  const limite = new Date(adesso.getTime() - GIORNI_CESTINO * 86_400_000).toISOString();
  const esito = { clienti: 0, pratiche: 0, documenti: 0 };

  // 1. clienti, uno alla volta: prima i file di tutti i loro documenti, poi la riga (il resto segue a cascata)
  const { data: clienti, error: e1 } = await admin.from("clients").select("id").not("eliminato_at", "is", null).lt("eliminato_at", limite).limit(200);
  if (e1) throw new Error(e1.message);
  for (const c of clienti ?? []) {
    const { data: docs } = await admin.from("documents").select("storage_path").eq("client_id", c.id);
    if (!(await rimuoviFile(admin, (docs ?? []).map((d) => d.storage_path)))) continue;
    const { error } = await admin.from("clients").delete().eq("id", c.id);
    if (error) console.error("Svuota cestino (cliente):", error.message);
    else esito.clienti++;
  }

  // 2. pratiche (le checklist seguono a cascata; pagamenti e attività restano, senza pratica)
  const { data: pratiche, error: e2 } = await admin.from("cases").delete().not("eliminato_at", "is", null).lt("eliminato_at", limite).select("id");
  if (e2) console.error("Svuota cestino (pratiche):", e2.message);
  esito.pratiche = pratiche?.length ?? 0;

  // 3. documenti singoli
  const { data: docs, error: e3 } = await admin.from("documents").select("id, storage_path").not("eliminato_at", "is", null).lt("eliminato_at", limite).limit(massimo);
  if (e3) throw new Error(e3.message);
  for (let i = 0; i < (docs?.length ?? 0); i += 100) {
    const blocco = docs!.slice(i, i + 100);
    if (!(await rimuoviFile(admin, blocco.map((d) => d.storage_path)))) continue;
    const { error } = await admin.from("documents").delete().in("id", blocco.map((d) => d.id));
    if (error) console.error("Svuota cestino (documenti):", error.message);
    else esito.documenti += blocco.length;
  }
  return esito;
}
