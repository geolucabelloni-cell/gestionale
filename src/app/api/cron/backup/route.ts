import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { eseguiBackup } from "@/lib/backup-notturno";

export const maxDuration = 300;

/**
 * Backup notturno (vedi vercel.json): copia di tutti i dati e dei documenti nuovi
 * nello spazio privato "backup" di Supabase. Se è impostata CRON_SECRET viene verificata.
 * Chiamarla in più non fa danni: copia solo ciò che manca.
 */
export async function GET(req: NextRequest) {
  const segreto = process.env.CRON_SECRET;
  if (segreto && req.headers.get("authorization") !== `Bearer ${segreto}`) return new NextResponse("Non autorizzato", { status: 401 });
  const stato = await eseguiBackup(createAdminClient());
  return NextResponse.json(stato, { status: stato.messaggio ? 500 : 200 });
}
