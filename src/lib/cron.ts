import "server-only";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Le operazioni notturne (backup, svuotamento del cestino) sono chiamate da Vercel Cron,
 * che invia «Authorization: Bearer <CRON_SECRET>» se la variabile è impostata.
 * Sul sito pubblicato la parola d'ordine è obbligatoria: senza, nessuno può avviarle
 * dall'esterno (in locale e nelle prove automatiche si possono chiamare liberamente).
 */
export function controllaCron(req: NextRequest): NextResponse | null {
  const segreto = process.env.CRON_SECRET;
  if (!segreto) {
    if (process.env.VERCEL) return new NextResponse("CRON_SECRET non impostata: operazione notturna bloccata", { status: 503 });
    return null;
  }
  return req.headers.get("authorization") === `Bearer ${segreto}` ? null : new NextResponse("Non autorizzato", { status: 401 });
}

/** Vero se le operazioni notturne possono partire (per l'avviso nelle Impostazioni). */
export const cronConfigurato = () => !!process.env.CRON_SECRET || !process.env.VERCEL;
