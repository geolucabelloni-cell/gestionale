import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Pencil, Phone, Mail, MoreHorizontal } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { registraConsultazione } from "@/lib/consultazioni";
import { aiDisponibile } from "@/lib/ai/claude";
import { data, giorniA, istanteFa, LINGUE, ora, STATI_PRATICA } from "@/lib/format";
import { formattaTelefono } from "@/lib/telefono";
import { Archivio } from "@/components/cliente/archivio";
import { ChatWhatsapp } from "@/components/chat-whatsapp";
import { EliminaCliente } from "@/components/cliente/elimina-cliente";
import { caricaModelliDocumento } from "@/lib/modelli-server";
import { PulsanteGeneraDocumento } from "@/components/cliente/genera-documento";
import { euro } from "@/lib/importi";
import { StrumentiAi } from "@/components/cliente/strumenti-ai";
import { SchedaPraticheCliente } from "./scheda-pratiche";
import { ColonnaLaterale, coloreScadenza, type ImpegnoLaterale, type PraticaLaterale } from "@/components/cliente/colonna-laterale";
import { AggiornaDaSolo } from "@/components/aggiorna-da-solo";

const SCHEDE = [
  { id: "pratiche", label: "Pratiche" },
  { id: "documenti", label: "Documenti personali" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "anagrafica", label: "Anagrafica" },
] as const;
// diario, agenda e pagamenti ora stanno dentro ogni pratica (i vecchi link continuano a funzionare)
const VECCHIE: Record<string, string> = { diario: "pratiche", agenda: "pratiche", pagamenti: "pratiche" };

export default async function ClientePage({ params, searchParams }: PageProps<"/clienti/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  // «pagamenti» ora sta dentro le pratiche (i vecchi link continuano a funzionare)
  const richiesta = typeof sp.tab === "string" ? (VECCHIE[sp.tab] ?? sp.tab) : "";
  const scheda = SCHEDE.find((s) => s.id === richiesta)?.id ?? "pratiche";
  const sezioneVecchia = sp.tab === "agenda" ? "agenda" : sp.tab === "pagamenti" ? "pagamenti" : undefined;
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
    supabase.from("documents").select("id", { count: "exact", head: true }).eq("client_id", id).is("case_id", null),
    supabase.from("cases").select("id, tipo, stato, compenso").eq("client_id", id).order("data_apertura", { ascending: false }),
    supabase.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("client_id", id).eq("da_gestire", true),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("client_id", id).eq("stato", "da_fare"),
    supabase.from("payments").select("importo, case_id").eq("client_id", id).eq("annullato", false),
    supabase.from("case_checklist").select("case_id, voce, fatto, ordine, cases!inner(client_id)").eq("cases.client_id", id).order("ordine"),
    supabase
      .from("appointments")
      .select("id, inizio, titolo, tipo")
      .eq("client_id", id)
      .gte("inizio", istanteFa(0))
      .neq("stato", "annullato")
      .order("inizio")
      .limit(3),
    supabase.from("tasks").select("id, titolo, scadenza").eq("client_id", id).eq("stato", "da_fare").order("scadenza", { nullsFirst: false }).limit(3),
  ]);
  if (!c) notFound();
  registraConsultazione({
    utente: profilo.id,
    officeId: c.office_id,
    azione: "apre_scheda_cliente",
    entita: "clients",
    entitaId: c.id,
    dettagli: { nome: `${c.cognome} ${c.nome}` },
  });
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
                  // dal telefono basta toccarlo per chiamare
                  <a
                    href={`tel:+${c.telefono.replace(/^\+/, "")}`}
                    className="inline-flex items-center gap-1 text-sm font-normal text-slate-600 hover:text-brand-600"
                  >
                    <Phone size={14} /> {formattaTelefono(c.telefono)}
                  </a>
                )}
                {c.email && (
                  <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 text-sm font-normal break-all text-slate-600 hover:text-brand-600">
                    <Mail size={14} /> {c.email}
                  </a>
                )}
                {c.tags
                  .filter((t) => t !== "importato")
                  .map((t) => (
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
                    <b>
                      {gPermesso !== null && gPermesso < 0 ? "scaduto" : "scade"} {data(c.permesso_scadenza)}
                    </b>
                    {gPermesso !== null && gPermesso >= 0 && gPermesso <= 180 && ` (tra ${gPermesso} gg)`}
                  </>
                ) : (
                  "—"
                )}
              </Pillola>
            )}
            {c.passaporto_scadenza && (
              <Pillola colore={coloreScadenza(gPassaporto)} href={`/clienti/${c.id}?tab=anagrafica`}>
                Passaporto:{" "}
                <b>
                  {gPassaporto !== null && gPassaporto < 0 ? "scaduto" : "valido fino al"} {data(c.passaporto_scadenza)}
                </b>
              </Pillola>
            )}
            {/* sui monitor grandi pratiche e pagamenti sono nella colonna a destra */}
            <Pillola colore="neutro" href={`/clienti/${c.id}?tab=pratiche`} soloStretto>
              {pratiche.length
                ? pratiche.map((x, n) => (
                    <span key={x.id}>
                      {n > 0 && " · "}
                      <b>{x.tipo}</b> ({STATI_PRATICA[x.stato]}
                      {x.voci.length > 0 && `, documenti ${x.voci.filter((v) => v.fatto).length}/${x.voci.length}`})
                    </span>
                  ))
                : "Nessuna pratica in corso"}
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
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-slate-200">
          <div className="flex min-w-0 flex-wrap gap-x-1">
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
          {scheda === "pratiche" && (
            <SchedaPraticheCliente
              cliente={{ id: c.id, nome: c.nome, cognome: c.cognome, office_id: c.office_id }}
              puoAnnullare={profilo.ruolo !== "operatore"}
              puoEliminare={profilo.ruolo !== "operatore"}
              praticaRichiesta={typeof sp.pratica === "string" ? sp.pratica : undefined}
              sezioneRichiesta={typeof sp.sez === "string" ? sp.sez : sezioneVecchia}
            />
          )}
          {scheda === "documenti" && (
            <SchedaDocumenti clientId={c.id} officeId={c.office_id} pratiche={(tuttePratiche ?? []).map((x) => ({ id: x.id, tipo: x.tipo }))} />
          )}
          {scheda === "whatsapp" && (
            <>
              <AggiornaDaSolo />
              <SchedaWhatsapp clientId={c.id} telefono={c.telefono} />
            </>
          )}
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

function Pillola({
  colore,
  href,
  soloStretto,
  children,
}: {
  colore: keyof typeof COLORI_PILLOLA;
  href: string;
  soloStretto?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={`rounded-lg border px-2.5 py-1 hover:brightness-95 ${COLORI_PILLOLA[colore]} ${soloStretto ? "min-[1600px]:hidden" : ""}`}>
      {children}
    </Link>
  );
}

async function SchedaDocumenti({ clientId, officeId, pratiche }: { clientId: string; officeId: string; pratiche: { id: string; tipo: string }[] }) {
  const supabase = await createClient();
  const [{ data: cartelle }, { data: documenti }, { data: cestino }] = await Promise.all([
    supabase.from("folders").select("id, nome, parent_id").eq("client_id", clientId).order("nome"),
    supabase
      .from("documents")
      .select("id, nome, folder_id, mime_type, dimensione, origine, ai_riepilogo, ai_tipo_documento, created_at")
      .eq("client_id", clientId)
      .is("case_id", null) // quelli di una pratica stanno nella pratica
      .order("created_at", { ascending: false }),
    supabase.rpc("documenti_cestino", { cliente: clientId }),
  ]);
  return (
    <Archivio
      clientId={clientId}
      officeId={officeId}
      cartelle={cartelle ?? []}
      documenti={documenti ?? []}
      cestino={cestino ?? []}
      aiAttiva={aiDisponibile()}
      pratiche={pratiche}
    />
  );
}

async function SchedaWhatsapp({ clientId, telefono }: { clientId: string; telefono: string | null }) {
  const supabase = await createClient();
  const { data: messaggi } = await supabase
    .from("whatsapp_messages")
    .select("id, direzione, testo, tipo, created_at, ai_gestito, ai_categoria, da_gestire, document_id, stato_invio, telefono, office_id")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(300); // gli ultimi 300 (poi in ordine di data, dal più vecchio)
  // il cliente può scrivere da più numeri: si risponde a quello da cui ha scritto per ultimo
  const ultimo = messaggi?.[0];
  const numero = ultimo?.telefono ?? telefono;
  return (
    <div className="card p-4">
      {numero && (
        <div className="mb-3 flex justify-end">
          <Link href={`/whatsapp/${numero}${ultimo ? `?sede=${ultimo.office_id}` : ""}`} className="btn-primary">
            Apri conversazione e rispondi
          </Link>
        </div>
      )}
      <ChatWhatsapp messaggi={[...(messaggi ?? [])].reverse()} />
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
