import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { controllaCron } from "@/lib/cron";
import { eseguiBackup } from "@/lib/backup-notturno";

export const maxDuration = 300;

/**
 * Backup notturno (vedi vercel.json): copia di tutti i dati e dei documenti nuovi
 * nello spazio privato "backup" di Supabase. Protetta da CRON_SECRET (vedi lib/cron.ts).
 */
export async function GET(req: NextRequest) {
  const rifiuto = controllaCron(req);
  if (rifiuto) return rifiuto;
  const stato = await eseguiBackup(createAdminClient());
  return NextResponse.json(stato, { status: stato.messaggio ? 500 : 200 });
}
