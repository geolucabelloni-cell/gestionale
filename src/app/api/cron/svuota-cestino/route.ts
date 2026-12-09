import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { controllaCron } from "@/lib/cron";
import { svuotaCestino } from "@/lib/cestino";

export const maxDuration = 300;

/**
 * Chiamata ogni notte da Vercel (vedi vercel.json): cancella clienti, pratiche e documenti nel cestino da più di 30 giorni.
 * Protetta da CRON_SECRET (vedi lib/cron.ts).
 */
export async function GET(req: NextRequest) {
  const rifiuto = controllaCron(req);
  if (rifiuto) return rifiuto;
  try {
    return NextResponse.json(await svuotaCestino(createAdminClient()));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ errore: "Svuotamento non riuscito" }, { status: 500 });
  }
}
