import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { svuotaCestino } from "@/lib/cestino";

export const maxDuration = 300;

/**
 * Chiamata ogni notte da Vercel (vedi vercel.json): cancella i documenti nel cestino da più di 30 giorni.
 * Se è impostata la variabile CRON_SECRET, Vercel la invia e qui viene verificata.
 * Anche senza, chiamarla non fa danni: tocca solo documenti già scaduti nel cestino.
 */
export async function GET(req: NextRequest) {
  const segreto = process.env.CRON_SECRET;
  if (segreto && req.headers.get("authorization") !== `Bearer ${segreto}`) return new NextResponse("Non autorizzato", { status: 401 });
  try {
    const cancellati = await svuotaCestino(createAdminClient());
    return NextResponse.json({ cancellati });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ errore: "Svuotamento non riuscito" }, { status: 500 });
  }
}
