import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { BUCKET } from "@/lib/documenti";

export const GIORNI_CESTINO = 30;

/**
 * Cancella definitivamente (riga + file) i documenti nel cestino da più di 30 giorni.
 * Va chiamata con il client di servizio. Restituisce quanti documenti ha cancellato.
 */
export async function svuotaCestino(admin: SupabaseClient<Database>, adesso = new Date(), massimo = 2000) {
  const limite = new Date(adesso.getTime() - GIORNI_CESTINO * 86_400_000).toISOString();
  const { data, error } = await admin.from("documents").select("id, storage_path").not("eliminato_at", "is", null).lt("eliminato_at", limite).limit(massimo);
  if (error) throw new Error(error.message);
  let cancellati = 0;
  for (let i = 0; i < (data?.length ?? 0); i += 100) {
    const blocco = data!.slice(i, i + 100);
    const rimozione = await admin.storage.from(BUCKET).remove(blocco.map((d) => d.storage_path));
    if (rimozione.error) {
      console.error("Svuota cestino: file non rimossi", rimozione.error.message);
      continue; // la riga resta: si riproverà la notte successiva
    }
    const { error: e2 } = await admin.from("documents").delete().in("id", blocco.map((d) => d.id));
    if (e2) console.error("Svuota cestino:", e2.message);
    else cancellati += blocco.length;
  }
  return cancellati;
}
