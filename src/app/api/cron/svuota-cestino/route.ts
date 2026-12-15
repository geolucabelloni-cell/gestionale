import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { controllaCron } from "@/lib/cron";
import { svuotaCestino } from "@/lib/cestino";
import { controllaPec } from "@/lib/pec/elabora";
import { recuperaCallbell } from "@/lib/callbell-recupero";

export const maxDuration = 300;

/**
 * Chiamata ogni notte da Vercel (vedi vercel.json): cancella clienti, pratiche e documenti nel cestino da più di 30 giorni.
 * Legge anche le caselle PEC delle sedi (di giorno lo fa chi usa il gestionale; di notte e nel fine settimana ci pensa questo giro).
 * Protetta da CRON_SECRET (vedi lib/cron.ts).
 */
export async function GET(req: NextRequest) {
  const rifiuto = controllaCron(req);
  if (rifiuto) return rifiuto;
  try {
    const admin = createAdminClient();
    const cestino = await svuotaCestino(admin);
    // registro dei tentativi di accesso: si tengono 6 mesi
    await admin
      .from("tentativi_accesso")
      .delete()
      .lt("creato_at", new Date(Date.now() - 180 * 86_400_000).toISOString());
    const { data: sedi } = await admin.from("offices").select("id").not("pec_indirizzo", "is", null);
    const pec: Record<string, unknown> = {};
    for (const s of sedi ?? []) pec[s.id] = await controllaPec(admin, s.id, { forza: true });
    // WhatsApp via Callbell: messaggi arrivati di notte o nel fine settimana che il webhook non ha consegnato
    const { data: conCallbell } = await admin.from("offices").select("id").eq("wa_provider", "callbell");
    const callbell: Record<string, unknown> = {};
    for (const s of conCallbell ?? []) callbell[s.id] = await recuperaCallbell(s.id, { forza: true }).catch((e) => String(e));
    return NextResponse.json({ ...cestino, pec, callbell });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ errore: "Svuotamento non riuscito" }, { status: 500 });
  }
}
