import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, UserPlus, User } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formattaTelefono } from "@/lib/telefono";
import { oreTrascorse } from "@/lib/format";
import { ChatWhatsapp } from "@/components/chat-whatsapp";
import { canaleConfigurato, sedeConCanale } from "@/lib/whatsapp-service";
import { Risposta } from "./risposta";
import { AssociaCliente } from "./associa-cliente";
import { AggiornaDaSolo } from "@/components/aggiorna-da-solo";
import { AvvisoAltraSede } from "./altra-sede";
import { riassuntoClienti } from "@/lib/riassunto-cliente";
import { trovaInAltreSedi } from "@/lib/whatsapp-clienti";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo } from "@/lib/auth";

/** Il cliente della chat: quello a cui sono collegati i messaggi (anche con un altro numero), altrimenti per telefono. */
async function clienteDellaChat(supabase: Awaited<ReturnType<typeof createClient>>, officeId: string, telefono: string) {
  const { data: m } = await supabase
    .from("whatsapp_messages")
    .select("clients(id, nome, cognome)")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .not("client_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (m?.clients) return { data: m.clients };
  return supabase
    .from("clients")
    .select("id, nome, cognome")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .is("eliminato_at", null)
    .limit(1)
    .maybeSingle();
}

export default async function ConversazionePage({ params, searchParams }: PageProps<"/whatsapp/[telefono]">) {
  const { telefono } = await params;
  const sp = await searchParams;
  const supabase = await createClient();

  // sede: quella indicata, altrimenti quella dell'ultimo messaggio con questo numero
  let officeId = typeof sp.sede === "string" ? sp.sede : null;
  if (!officeId) {
    const { data } = await supabase
      .from("whatsapp_messages")
      .select("office_id")
      .eq("telefono", telefono)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    officeId = data?.office_id ?? null;
  }
  if (!officeId) {
    // nessun messaggio: si può comunque aprire dalla scheda cliente
    const { data: cli } = await supabase.from("clients").select("office_id").eq("telefono", telefono).limit(1).maybeSingle();
    officeId = cli?.office_id ?? null;
  }
  if (!officeId) notFound();

  const [{ data: recenti }, { data: cliente }, { data: sede }] = await Promise.all([
    supabase
      .from("whatsapp_messages")
      .select(
        "id, direzione, testo, tipo, created_at, ai_gestito, ai_categoria, ai_bozza, ai_motivo, da_gestire, document_id, stato_invio, nome_profilo, media_path",
      )
      .eq("office_id", officeId)
      .eq("telefono", telefono)
      .order("created_at", { ascending: false })
      .limit(300), // gli ultimi 300 (poi in ordine di data, dal più vecchio)
    clienteDellaChat(supabase, officeId, telefono),
    supabase.from("offices").select("nome").eq("id", officeId).single(),
  ]);

  if (!sede) notFound(); // la sede non è accessibile a questo utente
  // tag dello studio e pratiche aperte, come nel nome del contatto in Callbell
  const riassunto = cliente ? (await riassuntoClienti(supabase, [cliente.id])).get(cliente.id) : undefined;
  const sedeCanale = await sedeConCanale(officeId, telefono);
  const messaggi = [...(recenti ?? [])].reverse(); // dal più vecchio al più recente
  const ultimaDaGestire = [...(messaggi ?? [])].reverse().find((m) => m.da_gestire);
  const nomeProfilo = [...(messaggi ?? [])].reverse().find((m) => m.nome_profilo)?.nome_profilo;
  const allegatiInSospeso = (messaggi ?? []).filter((m) => m.media_path).length;
  const ultimoIn = [...(messaggi ?? [])].reverse().find((m) => m.direzione === "in");
  const finestraAperta = !!ultimoIn && oreTrascorse(ultimoIn.created_at) < 24;
  // non è un cliente di questa sede: è registrato in un'altra? (niente doppioni)
  const altraSede = cliente ? null : await trovaInAltreSedi(createAdminClient(), officeId, telefono, nomeProfilo ?? null);
  const profilo = await richiediProfilo();
  const vedeEntrambe =
    !!altraSede && (profilo.ruolo === "admin_rete" || (profilo.sedi.some((s) => s.id === altraSede.office_id) && profilo.sedi.some((s) => s.id === officeId)));

  return (
    <div className="mx-auto max-w-4xl">
      <AggiornaDaSolo />
      <Link href="/whatsapp" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
        <ArrowLeft size={16} /> Tutte le conversazioni
      </Link>

      {altraSede && (
        <AvvisoAltraSede officeId={officeId} sedeQui={sede.nome} telefono={telefono} sedeCliente={altraSede.sede} cliente={vedeEntrambe ? altraSede : null} />
      )}

      <div className="card mb-4 flex flex-wrap items-center gap-3 p-4">
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {cliente ? `${cliente.cognome} ${cliente.nome}` : (nomeProfilo ?? formattaTelefono(telefono))}
            {riassunto?.tag.map((t) => (
              <span key={t} className="badge bg-slate-100 text-xs text-slate-700">
                {t}
              </span>
            ))}
          </div>
          {!!riassunto?.pratiche.length && <div className="text-sm text-brand-700">{riassunto.pratiche.join(" · ")}</div>}
          <div className="text-sm text-slate-500">
            {formattaTelefono(telefono)} · {sede?.nome}
          </div>
        </div>
        {cliente ? (
          <Link href={`/clienti/${cliente.id}`} className="btn-secondary">
            <User size={16} /> Scheda cliente
          </Link>
        ) : (
          <>
            <AssociaCliente officeId={officeId} telefono={telefono} />
            <Link href={`/clienti/nuovo?telefono=${telefono}&nome=${encodeURIComponent(nomeProfilo ?? "")}`} className="btn-primary">
              <UserPlus size={16} /> Crea anagrafica
            </Link>
          </>
        )}
      </div>

      {!cliente && allegatiInSospeso > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-800">
          {allegatiInSospeso} allegati in attesa: verranno archiviati nella cartella WhatsApp quando crei o associ l&apos;anagrafica.
        </div>
      )}

      <div className="card p-4">
        <ChatWhatsapp messaggi={messaggi ?? []} />
      </div>

      <Risposta
        officeId={officeId}
        telefono={telefono}
        bozza={ultimaDaGestire?.ai_bozza ?? ""}
        motivo={ultimaDaGestire?.ai_motivo ?? null}
        daGestire={!!ultimaDaGestire}
        finestraAperta={finestraAperta}
        configurato={!!sedeCanale && canaleConfigurato(sedeCanale)}
      />
    </div>
  );
}
