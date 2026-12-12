import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getProfilo } from "@/lib/auth";
import { creaPdf } from "@/lib/pdf";
import { euro, importoInLettere, METODI_PAGAMENTO } from "@/lib/importi";
import { data as fmtData } from "@/lib/format";

/** Ricevuta di pagamento in PDF (l'accesso è verificato dalla RLS). */
export async function GET(_req: Request, ctx: RouteContext<"/api/ricevute/[id]">) {
  const p = await getProfilo();
  if (!p) return new NextResponse("Non autorizzato", { status: 401 });
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: pg } = await supabase
    .from("payments")
    .select("*, clients(nome, cognome, codice_fiscale, indirizzo, cap, citta), cases(tipo, riferimento_esterno, compenso), offices(nome, indirizzo, citta, telefono, email), profiles!payments_incassato_da_fkey(nome_completo)")
    .eq("id", id)
    .maybeSingle();
  if (!pg || !pg.clients || !pg.offices) return new NextResponse("Ricevuta non trovata", { status: 404 });
  if (pg.numero_ricevuta === null) return new NextResponse("Pagamento storico importato da TeamSystem: non ha una ricevuta del gestionale", { status: 404 });

  let riepilogo = "";
  if (pg.case_id && pg.cases?.compenso) {
    const { data: tutti } = await supabase.from("payments").select("importo, data, created_at").eq("case_id", pg.case_id).eq("annullato", false);
    // versato fino a questa ricevuta compresa
    const versato = (tutti ?? []).filter((x) => x.data < pg.data || (x.data === pg.data && x.created_at <= pg.created_at)).reduce((s, x) => s + Number(x.importo), 0);
    const residuo = Math.max(0, Number(pg.cases.compenso) - versato);
    riepilogo = `\nCompenso concordato per la pratica: ${euro(pg.cases.compenso)} – versato finora: ${euro(versato)} – ${residuo > 0 ? `residuo: ${euro(residuo)}` : "pratica saldata"}.\n`;
  }

  const c = pg.clients;
  const indirizzo = [c.indirizzo, [c.cap, c.citta].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const marchio = process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO";
  const sede = pg.offices.nome.toLowerCase().includes(marchio.toLowerCase()) ? pg.offices.nome : `${marchio} – ${pg.offices.nome}`;
  const testo = [
    `# RICEVUTA DI PAGAMENTO N. ${pg.numero_ricevuta}/${pg.anno}`,
    pg.annullato ? `## ANNULLATA – ${pg.annullato_motivo ?? ""}` : "",
    "",
    `${sede} dichiara di aver ricevuto da **${c.nome} ${c.cognome}**${c.codice_fiscale ? ` (codice fiscale ${c.codice_fiscale})` : ""}${indirizzo ? `, residente in ${indirizzo}` : ""},`,
    "",
    `la somma di **${euro(pg.importo)}** (${importoInLettere(Number(pg.importo))} euro)`,
    "",
    `a titolo di: ${pg.descrizione || (pg.cases ? `compenso per la pratica ${pg.cases.tipo}` : "prestazione professionale")}${pg.cases?.riferimento_esterno ? ` (rif. ${pg.cases.riferimento_esterno})` : ""}.`,
    riepilogo,
    `- Data del pagamento: ${fmtData(pg.data)}`,
    `- Modalità: ${METODI_PAGAMENTO[pg.metodo]}`,
    `- Incassato da: ${pg.profiles?.nome_completo ?? "—"}`,
    "",
    `${pg.offices.citta ?? ""}${pg.offices.citta ? ", " : ""}${fmtData(pg.data)}`,
    "",
    "Per lo studio",
    "\n" + "_".repeat(34),
    "",
    "Documento non valido ai fini fiscali: ricevuta interna di avvenuto pagamento.",
  ].join("\n");

  const bytes = await creaPdf({
    titoloDocumento: `Ricevuta ${pg.numero_ricevuta}/${pg.anno} – ${c.cognome} ${c.nome}`,
    testo,
    intestazione: { sede, sottotitolo: [[pg.offices.indirizzo, pg.offices.citta].filter(Boolean).join(", "), pg.offices.telefono, pg.offices.email].filter(Boolean).join(" · ") },
  });
  const nome = `Ricevuta ${pg.numero_ricevuta}-${pg.anno} ${c.cognome} ${c.nome}.pdf`;
  return new NextResponse(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(nome)}`, "Cache-Control": "no-store" },
  });
}
