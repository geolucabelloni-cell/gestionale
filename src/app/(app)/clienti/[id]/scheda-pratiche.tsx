import Link from "next/link";
import { ChevronDown, ChevronRight, FolderOpen } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { aiDisponibile } from "@/lib/ai/claude";
import { data, dataTraGiorni, giorniA, STATI_PRATICA } from "@/lib/format";
import { euro } from "@/lib/importi";
import { oggiRoma } from "@/lib/tempo";
import { inVista, operatoriVisibili, SELECT_APPUNTAMENTO } from "@/lib/agenda";
import { caricaAttivita } from "@/lib/attivita";
import { caricaModelliDocumento } from "@/lib/modelli-server";
import { BadgeScadenza } from "@/components/badge-scadenza";
import { Diario } from "@/components/cliente/diario";
import { Archivio } from "@/components/cliente/archivio";
import { ChecklistPratica } from "@/components/cliente/checklist-pratica";
import { PagamentiPratica, IncassiSenzaPratica, TotaliPagamenti } from "@/components/cliente/pagamenti";
import { AzioniPratica, COLORI_STATO, NuovaPratica } from "@/components/cliente/pratiche";
import { AppuntamentiCliente } from "@/components/agenda/appuntamenti-cliente";
import { ListaAttivita } from "@/components/attivita/lista-attivita";
import { PecPratica } from "@/components/pec/pec-pratica";
import { RegistraFirma } from "@/components/cliente/registra-firma";

const SEZIONI = [
  { id: "diario", label: "Diario" },
  { id: "documenti", label: "Documenti" },
  { id: "agenda", label: "Agenda" },
  { id: "pagamenti", label: "Pagamenti" },
  { id: "checklist", label: "Checklist" },
  { id: "pec", label: "PEC" },
] as const;
type Sezione = (typeof SEZIONI)[number]["id"];
const CHIUSE = ["conclusa_positiva", "conclusa_negativa", "archiviata"];
export const GENERALE = "generale";

/**
 * Scheda «Pratiche» del cliente: l'elenco delle pratiche; quella aperta mostra le sue sezioni
 * (diario, documenti, agenda, pagamenti, checklist). «Generale» raccoglie note e impegni
 * che non appartengono a una pratica.
 */
export async function SchedaPraticheCliente({
  cliente,
  puoAnnullare,
  puoEliminare,
  praticaRichiesta,
  sezioneRichiesta,
}: {
  cliente: { id: string; nome: string; cognome: string; office_id: string };
  puoAnnullare: boolean;
  puoEliminare: boolean;
  praticaRichiesta: string | undefined;
  sezioneRichiesta: string | undefined;
}) {
  const supabase = await createClient();
  const clientId = cliente.id;
  const [
    { data: pratiche },
    { data: note },
    { data: documenti },
    { data: cartelle },
    { data: voci },
    { data: incassi },
    { data: appt },
    attivita,
    operatori,
    modelli,
  ] = await Promise.all([
    supabase.from("cases").select("*").eq("client_id", clientId).order("data_apertura", { ascending: false }),
    supabase
      .from("client_notes")
      .select("id, numero, data_visita, testo, origine, rettifica_di, created_at, case_id, profiles(nome_completo)")
      .eq("client_id", clientId)
      .order("data_visita", { ascending: true })
      .order("numero", { ascending: true }),
    supabase
      .from("documents")
      .select("id, nome, folder_id, mime_type, dimensione, origine, ai_riepilogo, ai_tipo_documento, created_at, case_id")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false }),
    supabase.from("folders").select("id, nome, parent_id").eq("client_id", clientId).order("nome"),
    supabase.from("case_checklist").select("id, case_id, voce, fatto, document_id, cases!inner(client_id)").eq("cases.client_id", clientId).order("ordine"),
    supabase
      .from("payments")
      .select(
        "id, data, importo, metodo, descrizione, case_id, numero_ricevuta, anno, annullato, annullato_motivo, profiles!payments_incassato_da_fkey(nome_completo)",
      )
      .eq("client_id", clientId)
      .order("data", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("appointments").select(SELECT_APPUNTAMENTO).eq("client_id", clientId).order("inizio"),
    caricaAttivita(supabase, { clientId, conCompletate: true }),
    operatoriVisibili(supabase),
    caricaModelliDocumento(supabase, cliente.office_id),
  ]);

  const oggi = oggiRoma();
  const tutte = pratiche ?? [];
  // prima le pratiche in corso, poi quelle concluse
  const ordinate = [...tutte.filter((p) => !CHIUSE.includes(p.stato)), ...tutte.filter((p) => CHIUSE.includes(p.stato))];
  const elenco = tutte.map((p) => ({ id: p.id, tipo: p.tipo }));
  const perPagamenti = tutte.map((p) => ({ id: p.id, tipo: p.tipo, stato: p.stato, compenso: p.compenso === null ? null : Number(p.compenso) }));
  const listaIncassi = (incassi ?? []).map(({ profiles, ...i }) => ({ ...i, importo: Number(i.importo), operatore: profiles?.nome_completo ?? null }));
  const listaNote = (note ?? []).map((n) => ({ ...n, autore: n.profiles?.nome_completo ?? null }));
  const appuntamenti = (appt ?? []).map(inVista);

  const ultimaNota = (caseId: string | null) => [...listaNote].reverse().find((n) => n.case_id === caseId)?.data_visita;
  // pratica aperta: quella richiesta; altrimenti, tra le pratiche in corso e «Generale», quella con la nota più recente
  // (si riparte da dove si è lavorato l'ultima volta); senza note, la pratica in corso più recente
  const candidati = [...ordinate.filter((p) => !CHIUSE.includes(p.stato)).map((p) => p.id), GENERALE];
  const piuRecente = candidati.reduce<{ id: string; data: string } | null>((m, id) => {
    const d = ultimaNota(id === GENERALE ? null : id);
    return d && (!m || d > m.data) ? { id, data: d } : m;
  }, null);
  const aperta =
    praticaRichiesta === "nessuna"
      ? null
      : praticaRichiesta && (praticaRichiesta === GENERALE || tutte.some((p) => p.id === praticaRichiesta))
        ? praticaRichiesta
        : (piuRecente?.id ?? ordinate[0]?.id ?? GENERALE);
  const sezione: Sezione = SEZIONI.some((s) => s.id === sezioneRichiesta) ? (sezioneRichiesta as Sezione) : "diario";
  const link = (pratica: string | null, sez?: Sezione) =>
    `/clienti/${clientId}?tab=pratiche&pratica=${pratica ?? "nessuna"}${sez && sez !== "diario" ? `&sez=${sez}` : ""}`;

  const prossimo = (caseId: string | null) => appuntamenti.find((a) => (a.case_id ?? null) === caseId && a.data >= oggi && a.stato !== "annullato");

  // sezioni della pratica aperta (o di «Generale»)
  const contenuto = (caseId: string | null, nome: string) => {
    const sez: Sezione = caseId ? sezione : sezione === "agenda" || sezione === "pec" ? sezione : "diario";
    const docs = (documenti ?? []).filter((d) => d.case_id === caseId);
    return (
      <>
        <nav className="mb-3 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-100">
          {SEZIONI.filter((s) => caseId || s.id === "diario" || s.id === "agenda" || s.id === "pec").map((s) => {
            const conta =
              s.id === "diario"
                ? listaNote.filter((n) => n.case_id === caseId).length
                : s.id === "documenti"
                  ? docs.length
                  : s.id === "agenda"
                    ? appuntamenti.filter((a) => (a.case_id ?? null) === caseId && a.data >= oggi).length +
                      attivita.filter((a) => (a.case_id ?? null) === caseId && a.stato === "da_fare").length
                    : null;
            const checklist = s.id === "checklist" ? (voci ?? []).filter((v) => v.case_id === caseId) : null;
            return (
              <Link
                key={s.id}
                href={link(caseId ?? GENERALE, s.id)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-medium whitespace-nowrap ${sez === s.id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
              >
                {s.label}
                {!!conta && <span className="ml-1.5 badge bg-slate-100 text-slate-600">{conta}</span>}
                {checklist && checklist.length > 0 && (
                  <span className="ml-1.5 text-xs text-slate-500">
                    {checklist.filter((v) => v.fatto).length}/{checklist.length}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        {sez === "diario" && (
          <Diario
            clientId={clientId}
            caseId={caseId}
            nomePratica={caseId ? nome : undefined}
            pratiche={elenco}
            puoEliminare={puoEliminare}
            aiAttiva={aiDisponibile()}
            note={listaNote.filter((n) => n.case_id === caseId)}
          />
        )}
        {sez === "documenti" && caseId && (
          <div className="mb-3 flex justify-end">
            <RegistraFirma clientId={clientId} officeId={cliente.office_id} caseId={caseId} cliente={`${cliente.cognome} ${cliente.nome}`} />
          </div>
        )}
        {sez === "documenti" && caseId && (
          <Archivio
            clientId={clientId}
            officeId={cliente.office_id}
            cartelle={cartelle ?? []}
            documenti={docs}
            cestino={[]}
            aiAttiva={aiDisponibile()}
            caseId={caseId}
            pratiche={elenco}
          />
        )}
        {sez === "agenda" && (
          <div className="space-y-6">
            <AppuntamentiCliente
              cliente={cliente}
              appuntamenti={appuntamenti.filter((a) => (a.case_id ?? null) === caseId)}
              operatori={operatori}
              oggi={oggi}
              praticaFissa={caseId}
            />
            <div className="space-y-3">
              <h3 className="font-semibold">Attività e scadenze</h3>
              <ListaAttivita
                attivita={attivita.filter((a) => (a.case_id ?? null) === caseId)}
                operatori={operatori}
                oggi={oggi}
                tra7={dataTraGiorni(7)}
                clienteFisso={cliente}
                praticaFissa={caseId}
              />
            </div>
          </div>
        )}
        {sez === "pagamenti" && caseId && (
          <PagamentiPratica
            clientId={clientId}
            pratica={perPagamenti.find((x) => x.id === caseId)!}
            pratiche={perPagamenti}
            incassi={listaIncassi}
            puoAnnullare={puoAnnullare}
            oggi={oggi}
          />
        )}
        {sez === "pec" && <PecPratica cliente={cliente} caseId={caseId} nomePratica={nome} documenti={docs.map((d) => ({ id: d.id, nome: d.nome }))} />}
        {sez === "checklist" && caseId && (
          <ChecklistPratica
            caseId={caseId}
            clientId={clientId}
            voci={(voci ?? []).filter((v) => v.case_id === caseId).map((v) => ({ id: v.id, voce: v.voce, fatto: v.fatto, document_id: v.document_id }))}
            documenti={(documenti ?? []).map((d) => ({ id: d.id, nome: d.nome }))}
          />
        )}
      </>
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="mr-auto">
          <TotaliPagamenti pratiche={perPagamenti} incassi={listaIncassi} />
        </div>
        <NuovaPratica clientId={clientId} />
      </div>

      {ordinate.length === 0 && (
        <p className="card px-4 py-6 text-center text-sm text-slate-500">Nessuna pratica: le note e gli impegni stanno in «Generale» qui sotto.</p>
      )}

      {ordinate.map((p) => {
        const isAperta = aperta === p.id;
        const vociP = (voci ?? []).filter((v) => v.case_id === p.id);
        const fatti = vociP.filter((v) => v.fatto).length;
        const compenso = p.compenso === null ? 0 : Number(p.compenso);
        const incassato = listaIncassi.filter((i) => i.case_id === p.id && !i.annullato).reduce((t, i) => t + i.importo, 0);
        const residuo = Math.max(0, compenso - incassato);
        const pross = prossimo(p.id);
        const ultima = ultimaNota(p.id);
        return (
          <section key={p.id} className={`card ${isAperta ? "border-brand-300 shadow-md shadow-brand-100/40" : ""}`} aria-label={`Pratica ${p.tipo}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <Link href={link(isAperta ? null : p.id)} className="flex min-w-0 items-center gap-2" aria-expanded={isAperta}>
                {isAperta ? <ChevronDown size={16} className="shrink-0 text-slate-400" /> : <ChevronRight size={16} className="shrink-0 text-slate-400" />}
                <span className="truncate font-semibold">{p.tipo}</span>
                <span className={`badge ${COLORI_STATO[p.stato]}`}>{STATI_PRATICA[p.stato]}</span>
              </Link>
              <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                {vociP.length > 0 && (
                  <span className="flex items-center gap-1.5">
                    Documenti {fatti}/{vociP.length}
                    <span className="h-1.5 w-16 rounded-full bg-slate-100">
                      <span className="block h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.round((fatti / vociP.length) * 100)}%` }} />
                    </span>
                  </span>
                )}
                {compenso > 0 && (
                  <span className={residuo > 0 ? "font-medium text-red-600" : "text-green-700"}>{residuo > 0 ? `mancano ${euro(residuo)}` : "saldata"}</span>
                )}
                {pross && (
                  <span>
                    Prossimo: {data(pross.data)} {pross.titolo}
                  </span>
                )}
                {p.prossima_scadenza && (
                  <span className="flex items-center gap-1">
                    Scadenza {data(p.prossima_scadenza)} <BadgeScadenza giorni={giorniA(p.prossima_scadenza)} />
                  </span>
                )}
                {!isAperta && ultima && <span className="text-slate-400">Ultima nota {data(ultima)}</span>}
              </div>
            </div>
            {isAperta && (
              <div className="border-t border-slate-100 px-4 pt-2 pb-4">
                <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>Aperta il {data(p.data_apertura)}</span>
                  {p.riferimento_esterno && <span>Rif. {p.riferimento_esterno}</span>}
                  {p.descrizione && <span className="text-slate-600">{p.descrizione}</span>}
                  <span className="ml-auto">
                    <AzioniPratica clientId={clientId} pratica={p} modelli={modelli} pratiche={elenco} mancanti={vociP.some((v) => !v.fatto)} />
                  </span>
                </div>
                {contenuto(p.id, p.tipo)}
              </div>
            )}
          </section>
        );
      })}

      {/* Generale: ciò che non appartiene a una pratica */}
      <section className={`card ${aperta === GENERALE ? "border-slate-300" : ""}`} aria-label="Generale">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <Link href={link(aperta === GENERALE ? null : GENERALE)} className="flex items-center gap-2" aria-expanded={aperta === GENERALE}>
            {aperta === GENERALE ? <ChevronDown size={16} className="text-slate-400" /> : <ChevronRight size={16} className="text-slate-400" />}
            <FolderOpen size={16} className="text-slate-400" />
            <span className="font-semibold text-slate-700">Generale</span>
            <span className="text-xs text-slate-500">note e impegni senza pratica</span>
          </Link>
          <span className="ml-auto text-xs text-slate-500">
            {listaNote.filter((n) => !n.case_id).length} note
            {ultimaNota(null) && ` · ultima ${data(ultimaNota(null))}`}
          </span>
        </div>
        {aperta === GENERALE && <div className="border-t border-slate-100 px-4 pt-2 pb-4">{contenuto(null, "Generale")}</div>}
      </section>

      <IncassiSenzaPratica clientId={clientId} pratiche={perPagamenti} incassi={listaIncassi} puoAnnullare={puoAnnullare} oggi={oggi} />
    </div>
  );
}
