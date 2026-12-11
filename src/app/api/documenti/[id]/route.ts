import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { BUCKET } from "@/lib/documenti";
import { getProfilo } from "@/lib/auth";
import { registraConsultazione } from "@/lib/consultazioni";

/** Apre/scarica un documento con un link temporaneo (60 s). L'accesso è verificato dalla RLS. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/documenti/[id]">) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const [{ data: doc }, profilo] = await Promise.all([supabase.from("documents").select("storage_path, nome, office_id, client_id").eq("id", id).maybeSingle(), getProfilo()]);
  if (!doc || !profilo?.mfaOk) return new NextResponse("Documento non trovato", { status: 404 });
  registraConsultazione({ utente: profilo.id, officeId: doc.office_id, azione: "apre_documento", entita: "documents", entitaId: id, dettagli: { nome: doc.nome, cliente: doc.client_id } });
  const download = req.nextUrl.searchParams.has("download");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(doc.storage_path, 60, download ? { download: doc.nome } : undefined);
  if (error || !data) return new NextResponse("Errore archivio", { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}
