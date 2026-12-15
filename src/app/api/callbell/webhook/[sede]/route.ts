import crypto from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { leggiEventoCallbell } from "@/lib/callbell";
import { gestisciEventoCallbell } from "@/lib/callbell-recupero";

export const maxDuration = 120;

/**
 * Webhook Callbell di una sede: https://<dominio>/api/callbell/webhook/<id-sede>?token=<segreto>
 * Il segreto è generato nelle Impostazioni sede e va incollato in Callbell (Impostazioni → Webhook).
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/callbell/webhook/[sede]">) {
  const { sede } = await ctx.params;
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const db = createAdminClient();
  const { data: segreti } = await db.from("office_secrets").select("callbell_webhook_token").eq("office_id", sede).maybeSingle();
  const atteso = segreti?.callbell_webhook_token ?? "";
  const a = Buffer.from(token);
  const b = Buffer.from(atteso);
  if (!atteso || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return new NextResponse("Non autorizzato", { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new NextResponse("JSON non valido", { status: 400 });
  }
  const ev = leggiEventoCallbell(body);
  // registrazione subito; allegati e AI dopo aver risposto a Callbell
  const { dopo } = await gestisciEventoCallbell(sede, ev);
  if (dopo) after(dopo);
  return NextResponse.json({ ok: true });
}
