import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** L'importazione da TeamSystem è nascosta finché la sede centrale non la accende (Impostazioni → Avanzate). */
export async function importazioneAttiva(db: SupabaseClient<Database>) {
  const { data } = await db.from("impostazioni_rete").select("valore").eq("chiave", "importazione_attiva").maybeSingle();
  return data?.valore === true;
}
