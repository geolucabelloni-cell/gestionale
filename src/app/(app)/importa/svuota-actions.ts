"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediRuolo } from "@/lib/auth";
import { svuotaSede, type EsitoSvuota } from "@/lib/svuota-sede";

const FRASE_CONFERMA = "CANCELLA TUTTO";

/** Solo sede centrale, con la frase di conferma scritta a mano. */
export async function svuotaSedeAction(officeId: string, conferma: string): Promise<EsitoSvuota> {
  const p = await richiediRuolo("admin_rete");
  if (conferma.trim().toUpperCase() !== FRASE_CONFERMA) return { errore: `Scrivi esattamente «${FRASE_CONFERMA}» per confermare` };
  const supabase = await createClient();
  const { data: sede } = await supabase.from("offices").select("id").eq("id", officeId).maybeSingle();
  if (!sede) return { errore: "Sede non valida" };
  try {
    const r = await svuotaSede(createAdminClient(), officeId, p.id);
    revalidatePath("/", "layout");
    return r;
  } catch (e) {
    return { errore: e instanceof Error ? e.message : String(e) };
  }
}
