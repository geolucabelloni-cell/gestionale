import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_PEC } from "@/lib/pec/elabora";
import { getProfilo } from "@/lib/auth";
import { registraConsultazione } from "@/lib/consultazioni";

/**
 * Scarica il messaggio PEC originale (.eml, con firma del gestore: vale come prova).
 * Il bucket «pec» non è leggibile dagli utenti: la visibilità del messaggio è verificata con la RLS,
 * poi il link temporaneo è firmato con la chiave di servizio.
 */
export async function GET(_: Request, ctx: RouteContext<"/api/pec/[id]">) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const [{ data: m }, profilo] = await Promise.all([supabase.from("pec_messaggi").select("storage_path, oggetto, tipo, office_id").eq("id", id).maybeSingle(), getProfilo()]);
  if (!m?.storage_path || !profilo?.mfaOk) return new NextResponse("PEC non trovata", { status: 404 });
  registraConsultazione({ utente: profilo.id, officeId: m.office_id, azione: "scarica_pec", entita: "pec_messaggi", entitaId: id, dettagli: { oggetto: m.oggetto } });
  const nome = `${m.tipo === "posta-certificata" || m.tipo === "inviata" ? "PEC" : m.tipo} - ${(m.oggetto ?? "senza oggetto").replace(/[\\/:*?"<>|\r\n]+/g, " ").slice(0, 80)}.eml`;
  const { data, error } = await createAdminClient().storage.from(BUCKET_PEC).createSignedUrl(m.storage_path, 60, { download: nome });
  if (error || !data) return new NextResponse("Errore archivio", { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}
