import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Pencil, Phone, Mail, MoreHorizontal } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { aiDisponibile } from "@/lib/ai/claude";
import { data, dataTraGiorni, giorniA, istanteFa, LINGUE, ora, STATI_PRATICA } from "@/lib/format";
import { formattaTelefono } from "@/lib/telefono";
import { Diario } from "@/components/cliente/diario";
import { Archivio } from "@/components/cliente/archivio";
import { Pratiche } from "@/components/cliente/pratiche";
import { ChatWhatsapp } from "@/components/chat-whatsapp";
import { EliminaCliente } from "@/components/cliente/elimina-cliente";
import { AppuntamentiCliente } from "@/components/agenda/appuntamenti-cliente";
import { ListaAttivita } from "@/components/attivita/lista-attivita";
import { inVista, operatoriVisibili, SELECT_APPUNTAMENTO } from "@/lib/agenda";
import { caricaAttivita } from "@/lib/attivita";
import { caricaModelliDocumento } from "@/lib/modelli-server";
import { PulsanteGeneraDocumento } from "@/components/cliente/genera-documento";
import { oggiRoma } from "@/lib/tempo";
import { euro } from "@/lib/importi";
import { StrumentiAi } from "@/components/cliente/strumenti-ai";
import { ColonnaLaterale, coloreScadenza, type ImpegnoLaterale, type PraticaLaterale } from "@/components/cliente/colonna-laterale";

const SCHEDE = [
  { id: "diario", label: "Diario" },
  { id: "documenti", label: "Documenti" },
  { id: "agenda", label: "Agenda e attività" },
  { id: "pratiche", label: "Pratiche" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "anagrafica", label: "Anagrafica" },
] as const;

export default async function ClientePage({ params, searchParams }: PageProps<"/clienti/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  // «pagamenti» ora sta dentro le pratiche (i vecchi link continuano a funzionare)
  const scheda = SCHEDE.find((s) => s.id === (sp.tab === "pagamenti" ? "pratiche" : sp.tab))?.id ?? "diario";
  const supabase = await createClient();

  // tutte le richieste partono insieme (una sola attesa invece di quattro in fila)
  const [
    profilo,
    { data: c },
    { count: nNote },
    { count: nDoc },
    { data: tuttePratiche },
    { count: nWa },
    { count: nAtt },
    { data: pagati },
    { data: vociTutte },
    { data: appuntamenti },
    { data: attivita },
  ] = await Promise.all([
    richiediProfilo(),
    supabase.from("clients").select("*, offices(nome)").eq("id", id).maybeSingle(),
    supabase.from("client_notes").select("id", { count: "exact", head: true }).eq("client_id", id),
    supabase.from("documents").select("id", { count: "exact", head: true }).eq("client_id", id),
    supabase.from("cases").select("id, tipo, stato, compenso").eq("client_id", id).order("data_apertura", { ascending: false }),
    supabase.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("client_id", id).eq("da_gestire", true),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("client_id", id).eq("stato", "da_fare"),
    supabase.from("payments").select("importo, case_id").eq("client_id", id).eq("annullato", false),
    supabase.from("case_checklist").select("case_id, voce, fatto, ordine, cases!inner(client_id)").eq("cases.client_id", id).order("ordine"),
    supabase.from("appointments").select("id, inizio, titolo, tipo").eq("client_id", id).gte("inizio", istanteFa(0)).neq("stato", "annullato").order("inizio").limit(3),
    supabase.from("tasks").select("id, titolo, scadenza").eq("client_id", id).eq("stato", "da_fare").order("scadenza", { nullsFirst: false }).limit(3),
  ]);
  if (!c) notFound();
  const CHIUSE = ["conclusa_positiva", "conclusa_negativa", "archiviata"];
  const praticheAperte = (tuttePratiche ?? []).filter((x) => !CHIUSE.includes(x.stato));
  const voci = vociTutte ?? [];
  const daIncassare = (tuttePratiche ?? []).reduce(
    (s, p) => s + Math.max(0, Number(p.compenso ?? 0) - (pagati ?? []).filter((x) => x.case_id === p.id).reduce((t, x) => t + Number(x.importo), 0)),
    0,
  );
  const conteggi: Record<string, number | null> = { agenda: nAtt, diario: nNote, documenti: nDoc, pratiche: praticheAperte.length, whatsapp: nWa };

  const pratiche: PraticaLaterale[] = praticheAperte.map((x) => ({
    id: x.id,
    tipo: x.tipo,
    stato: x.stato,
    voci: voci.filter((v) => v.case_id === x.id),
  }));
  const compenso = (tuttePratiche ?? []).reduce((t, x) => t + Number(x.compenso ?? 0), 0);
  const incassato = (pagati ?? []).reduce((t, x) => t + Number(x.importo), 0);
  const impegni: ImpegnoLaterale[] = [
    ...(appuntamenti ?? []).map((a) => ({ chiave: a.id, quando: `${data(a.inizio)} ${ora(a.inizio)}`, testo: a.titolo || a.tipo, tab: "agenda" as const })),
    ...(attivita ?? []).map((t) => ({ chiave: t.id, quando: t.scadenza ? `entro ${data(t.scadenza)}` : "", testo: t.titolo, tab: "agenda" as const })),
  ];
  const gPermesso = giorniA(c.permesso_scadenza);
  const gPassaporto = giorniA(c.passaporto_scadenza);
  const riassunto = { testo: c.ai_riassunto, aggiornatoIl: c.ai_riassunto_at, noteAllora: c.ai_riassunto_note };
  const dettagli = [c.cittadinanza, c.data_nascita ? `nato/a il ${data(c.data_nascita)}` : null].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto grid max-w-[1920px] gap-5 min-[1600px]:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        {/* Intestazione compatta */}
        <div className="card mb-3 px-5 py-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs text-slate-400">
                Cliente n. {c.codice}
                {profilo.ruolo === "admin_rete" && ` · ${c.offices?.nome}`}
                {dettagli && ` · ${dettagli}`}
              </div>
              <h1 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-2xl font-semibold">
                {c.cognome} {c.nome}
                {c.telefono && (
                  <span className="inline-flex items-center gap-1 text-sm font-normal text-slate-600">
                    <Phone size={14} /> {formattaTelefono(c.telefono)}
                  </span>
                )}
                {c.email && (
                  <span className="inline-flex items-center gap-1 text-sm font-normal text-slate-600">
                    <Mail size={14} /> {c.email}
                  </span>
                )}
                {c.tags.filter((t) => t !== "importato").map((t) => (
                  <span key={t} className="badge bg-slate-100 text-xs font-medium text-slate-600">
                    {t}
                  </span>
                ))}
              </h1>
            </div>
            <div className="flex items-start gap-1.5">
              <Suspense fallback={<span className="btn-secondary px-3 py-1.5 text-sm opacity-60">Genera documento</span>}>
                <GeneraDocumentoCliente clientId={c.id} officeId={c.office_id} pratiche={(tuttePratiche ?? []).map((x) => ({ id: x.id, tipo: x.tipo }))} />
              </Suspense>
              {profilo.ruolo !== "operatore" && (
                <details className="relative">
                  <summary className="btn-secondary cursor-pointer list-none px-2.5 py-1.5" aria-label="Altre azioni" title="Altre azioni">
                    <MoreHorizontal size={16} />
                  </summary>
                  <div className="absolute right-0 z-30 mt-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                    <EliminaCliente clientId={c.id} />
                  </div>
                </details>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2 text-[13px]">
            {(c.permesso_scadenza || c.permesso_tipo) && (
            <Pillola colore={c.permesso_scadenza ? coloreScadenza(gPermesso) : "neutro"} href={`/clienti/${c.id}?tab=anagrafica`}>
              Permesso{c.permesso_tipo ? ` (${c.permesso_tipo})` : ""}:{" "}
              {c.permesso_scadenza ? (
                <>
                  <b>{gPermesso !== null && gPermesso < 0 ? "scaduto" : "scade"} {data(c.permesso_scadenza)}</b>
                  {gPermesso !== null && gPermesso >= 0 && gPermesso <= 180 && ` (tra ${gPermesso} gg)`}
                </>
              ) : (
                "—"
              )}
            </Pillola>
            )}
            {c.passaporto_scadenza && (
              <Pillola colore={coloreScadenza(gPassaporto)} href={`/clienti/${c.id}?tab=anagrafica`}>
                Passaporto: <b>{gPassaporto !== null && gPassaporto < 0 ? "scaduto" : "valido fino al"} {data(c.passaporto_scadenza)}</b>
              </Pillola>
            )}
            {/* sui monitor grandi pratiche e pagamenti sono nella colonna a destra */}
            <Pillola colore="neutro" href={`/clienti/${c.id}?tab=pratiche`} soloStretto>
              {pratiche.length ? (
                pratiche.map((x, n) => (
                  <span key={x.id}>
                    {n > 0 && " · "}
                    <b>{x.tipo}</b> ({STATI_PRATICA[x.stato]}
                    {x.voci.length > 0 && `, documenti ${x.voci.filter((v) => v.fatto).length}/${x.voci.length}`})
                  </span>
                ))
              ) : (
                "Nessuna pratica in corso"
              )}
            </Pillola>
            <Pillola colore={daIncassare > 0 ? "rosso" : "neutro"} href={`/clienti/${c.id}?tab=pratiche`} soloStretto>
              {daIncassare > 0 ? (
                <>
                  Da incassare: <b>{euro(daIncassare)}</b>
                  {compenso > 0 && ` su ${euro(compenso)}`}
                </>
              ) : (pagati ?? []).length ? (
                "Pagamenti in regola"
              ) : (
                "Nessun pagamento"
              )}
            </Pillola>
          </div>
        </div>

        {/* Schede + strumenti AI */}
        <div className="mb-3 flex items-end justify-between gap-2 border-b border-slate-200">
          <div className="flex min-w-0 gap-1 overflow-x-auto overflow-y-hidden">
            {SCHEDE.map((s) => (
              <Link
                key={s.id}
                href={`/clienti/${c.id}?tab=${s.id}`}
                className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap ${
                  scheda === s.id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                {s.label}
                {!!conteggi[s.id] && (
                  <span className={`ml-1.5 badge ${s.id === "whatsapp" ? "bg-red-500 text-white" : "bg-slate-100 text-slate-600"}`}>{conteggi[s.id]}</span>
                )}
              </Link>
            ))}
          </div>
          <StrumentiAi clientId={c.id} aiAttiva={aiDisponibile()} riassunto={riassunto} noteTotali={nNote ?? 0} />
        </div>

        <Suspense key={scheda} fallback={<CaricamentoScheda />}>
        {scheda === "diario" && <SchedaDiario clientId={c.id} puoEliminare={profilo.ruolo !== "operatore"} />}
        {scheda === "documenti" && <SchedaDocumenti clientId={c.id} officeId={c.office_id} />}
        {scheda === "agenda" && <SchedaAgenda cliente={{ id: c.id, nome: c.nome, cognome: c.cognome }} />}
        {scheda === "pratiche" && <SchedaPratiche clientId={c.id} officeId={c.office_id} puoAnnullare={profilo.ruolo !== "operatore"} />}
        {scheda === "whatsapp" && <SchedaWhatsapp clientId={c.id} telefono={c.telefono} />}
        {scheda === "anagrafica" && <SchedaAnagrafica c={c} />}
        </Suspense>
      </div>

      <ColonnaLaterale
        clientId={c.id}
        permesso={{ tipo: c.permesso_tipo, scadenza: c.permesso_scadenza, giorni: gPermesso }}
        passaporto={{ scadenza: c.passaporto_scadenza, giorni: gPassaporto }}
        pratiche={pratiche}
        pagamenti={{ compenso, incassato, daIncassare }}
        impegni={impegni}
        riassunto={riassunto}
        noteTotali={nNote ?? 0}
        aiAttiva={aiDisponibile()}
      />
    </div>
  );
}

async function GeneraDocumentoCliente({ clientId, officeId, pratiche }: { clientId: string; officeId: string; pratiche: { id: string; tipo: string }[] }) {
  const supabase = await createClient();
  const modelli = await caricaModelliDocumento(supabase, officeId);
  return <PulsanteGeneraDocumento clientId={clientId} modelli={modelli} pratiche={pratiche} />;
}

function CaricamentoScheda() {
  return (
    <div className="animate-pulse space-y-2" aria-busy="true" aria-label="Caricamento">
      <div className="h-16 rounded-xl bg-slate-100" />
      <div className="h-16 rounded-xl bg-slate-100" />
      <div className="h-16 rounded-xl bg-slate-100" />
    </div>
  );
}

const COLORI_PILLOLA = {
  rosso: "border-red-200 bg-red-50 text-red-800",
  giallo: "border-amber-200 bg-amber-50 text-amber-800",
  verde: "border-green-200 bg-green-50 text-green-800",
  neutro: "border-slate-200 bg-slate-50 text-slate-700",
} as const;

function Pillola({ colore, href, soloStretto, children }: { colore: keyof typeof COLORI_PILLOLA; href: string; soloStretto?: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} className={`rounded-lg border px-2.5 py-1 hover:brightness-95 ${COLORI_PILLOLA[colore]} ${soloStretto ? "min-[1600px]:hidden" : ""}`}>
      {children}
    </Link>
  );
}

async function SchedaDiario({ clientId, puoEliminare }: { clientId: string; puoEliminare: boolean }) {
  const supabase = await createClient();
  const { data: note } = await supabase
    .from("client_notes")
    .select("id, numero, data_visita, testo, origine, rettifica_di, created_at, profiles(nome_completo)")
    .eq("client_id", clientId)
    // in ordine cronologico, dalla più vecchia alla più recente (le note scritte in ritardo finiscono al loro posto)
    .order("data_visita", { ascending: true })
    .order("numero", { ascending: true });
  return (
    <Diario
      clientId={clientId}
      puoEliminare={puoEliminare}
      aiAttiva={aiDisponibile()}
      note={(note ?? []).map((n) => ({ ...n, autore: n.profiles?.nome_completo ?? null }))}
    />
  );
}

async function SchedaDocumenti({ clientId, officeId }: { clientId: string; officeId: string }) {
  const supabase = await createClient();
  const [{ data: cartelle }, { data: documenti }, { data: cestino }] = await Promise.all([
    supabase.from("folders").select("id, nome, parent_id").eq("client_id", clientId).order("nome"),
    supabase
      .from("documents")
      .select("id, nome, folder_id, mime_type, dimensione, origine, ai_riepilogo, ai_tipo_documento, created_at")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false }),
    supabase.rpc("documenti_cestino", { cliente: clientId }),
  ]);
  return <Archivio clientId={clientId} officeId={officeId} cartelle={cartelle ?? []} documenti={documenti ?? []} cestino={cestino ?? []} aiAttiva={aiDisponibile()} />;
}

async function SchedaAgenda({ cliente }: { cliente: { id: string; nome: string; cognome: string } }) {
  const supabase = await createClient();
  const [{ data: appt }, attivita, operatori] = await Promise.all([
    supabase.from("appointments").select(SELECT_APPUNTAMENTO).eq("client_id", cliente.id).order("inizio"),
    caricaAttivita(supabase, { clientId: cliente.id, conCompletate: true }),
    operatoriVisibili(supabase),
  ]);
  const oggi = oggiRoma();
  return (
    <div className="space-y-8">
      <AppuntamentiCliente cliente={cliente} appuntamenti={(appt ?? []).map(inVista)} operatori={operatori} oggi={oggi} />
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Attività e scadenze</h2>
        <ListaAttivita attivita={attivita} operatori={operatori} oggi={oggi} tra7={dataTraGiorni(7)} clienteFisso={cliente} />
      </div>
    </div>
  );
}

async function SchedaPratiche({ clientId, officeId, puoAnnullare }: { clientId: string; officeId: string; puoAnnullare: boolean }) {
  const supabase = await createClient();
  const [{ data: pratiche }, { data: voci }, { data: documenti }, modelli, { data: incassi }] = await Promise.all([
    supabase.from("cases").select("*").eq("client_id", clientId).order("data_apertura", { ascending: false }),
    supabase.from("case_checklist").select("id, case_id, voce, fatto, document_id, cases!inner(client_id)").eq("cases.client_id", clientId).order("ordine"),
    supabase.from("documents").select("id, nome").eq("client_id", clientId).order("created_at", { ascending: false }),
    caricaModelliDocumento(supabase, officeId),
    supabase
      .from("payments")
      .select("id, data, importo, metodo, descrizione, case_id, numero_ricevuta, anno, annullato, annullato_motivo, profiles!payments_incassato_da_fkey(nome_completo)")
      .eq("client_id", clientId)
      .order("data", { ascending: false })
      .order("created_at", { ascending: false }),
  ]);
  const checklist: Record<string, { id: string; voce: string; fatto: boolean; document_id: string | null }[]> = {};
  for (const v of voci ?? []) (checklist[v.case_id] ??= []).push({ id: v.id, voce: v.voce, fatto: v.fatto, document_id: v.document_id });
  return (
    <Pratiche
      clientId={clientId}
      pratiche={pratiche ?? []}
      checklist={checklist}
      documenti={documenti ?? []}
      modelli={modelli}
      incassi={(incassi ?? []).map(({ profiles, ...i }) => ({ ...i, importo: Number(i.importo), operatore: profiles?.nome_completo ?? null }))}
      puoAnnullare={puoAnnullare}
      oggi={oggiRoma()}
    />
  );
}

async function SchedaWhatsapp({ clientId, telefono }: { clientId: string; telefono: string | null }) {
  const supabase = await createClient();
  const { data: messaggi } = await supabase
    .from("whatsapp_messages")
    .select("id, direzione, testo, tipo, created_at, ai_gestito, ai_categoria, da_gestire, document_id, stato_invio")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true })
    .limit(300);
  return (
    <div className="card p-4">
      {telefono && (
        <div className="mb-3 flex justify-end">
          <Link href={`/whatsapp/${telefono}`} className="btn-primary">
            Apri conversazione e rispondi
          </Link>
        </div>
      )}
      <ChatWhatsapp messaggi={messaggi ?? []} />
    </div>
  );
}

function SchedaAnagrafica({ c }: { c: Record<string, unknown> & { lingua_preferita: string } }) {
  const righe: [string, unknown][] = [
    ["Nome", c.nome],
    ["Cognome", c.cognome],
    ["Sesso", c.sesso],
    ["Data di nascita", data(c.data_nascita as string)],
    ["Luogo di nascita", c.luogo_nascita],
    ["Cittadinanza", c.cittadinanza],
    ["Codice fiscale", c.codice_fiscale],
    ["Stato civile", c.stato_civile],
    ["Telefono", formattaTelefono(c.telefono as string)],
    ["Email", c.email],
    ["Indirizzo", [c.indirizzo, c.cap, c.citta].filter(Boolean).join(", ")],
    ["Lingua preferita", LINGUE[c.lingua_preferita] ?? c.lingua_preferita],
    ["Passaporto", c.passaporto_numero],
    ["Scadenza passaporto", data(c.passaporto_scadenza as string)],
    ["Tipo permesso", c.permesso_tipo],
    ["N. permesso", c.permesso_numero],
    ["Scadenza permesso", data(c.permesso_scadenza as string)],
    ["Consenso privacy", c.consenso_privacy ? `Sì (${data(c.consenso_privacy_data as string)})` : "No"],
    ["Note generali", c.note_generali],
    ["Creato il", data(c.created_at as string)],
  ];
  return (
    <div className="card divide-y divide-slate-100">
      <div className="flex items-center justify-between px-5 py-3">
        <h2 className="font-semibold">Dati anagrafici</h2>
        <Link href={`/clienti/${c.id as string}/modifica`} className="btn-primary py-1.5 text-sm">
          <Pencil size={15} /> Modifica
        </Link>
      </div>
      {righe.map(([k, v]) => (
        <div key={k} className="grid grid-cols-3 gap-4 px-5 py-2.5 text-sm">
          <div className="text-slate-500">{k}</div>
          <div className="col-span-2 whitespace-pre-wrap">{(v as string) || "—"}</div>
        </div>
      ))}
    </div>
  );
}
