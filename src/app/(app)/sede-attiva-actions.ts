"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";

/** Collaboratore su più sedi: sceglie per quale sta lavorando (dove vanno clienti, pratiche e appuntamenti nuovi). */
export async function cambiaSedeAttiva(officeId: string) {
  const p = await richiediProfilo();
  if (!p.sedi.some((s) => s.id === officeId)) return { errore: "Sede non assegnata" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cambia_sede_attiva", { sede: officeId });
  if (error) return { errore: "Cambio di sede non riuscito" };
  await supabase.from("audit_log").insert({ azione: "sede_attiva_cambiata", entita: "offices", entita_id: officeId, office_id: officeId, user_id: p.id });
  revalidatePath("/", "layout");
  return { ok: true };
}
