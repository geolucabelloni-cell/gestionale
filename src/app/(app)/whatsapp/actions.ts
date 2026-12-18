"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo } from "@/lib/auth";
import { canaleConfigurato, caricaSede, inviaTestoSede, sedeConCanale } from "@/lib/whatsapp-service";
import { caricaContestoCliente, oggiISO } from "@/lib/contesto";
import { generaRispostaWhatsapp, AiNonConfigurata } from "@/lib/ai/claude";
import { queryClienti } from "@/lib/ricerca";
import { collegaChatAlCliente, trovaClientePerWhatsapp } from "@/lib/whatsapp-clienti";
import { analizzaDocumento } from "@/lib/documenti";

/** Verifica con la sessione dell'utente (RLS) che possa accedere alla sede. */
async function verificaSede(officeId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("offices").select("id").eq("id", officeId).maybeSingle();
  if (!data) throw new Error("Accesso negato");
}

export async function inviaRisposta(officeId: string, telefono: string, testo: string) {
  const profilo = await richiediProfilo();
  if (!testo.trim()) return { errore: "Messaggio vuoto" };
  await verificaSede(officeId);
  const sede = await sedeConCanale(officeId, telefono);
  if (!sede || !canaleConfigurato(sede)) return { errore: "Canale WhatsApp della sede non configurato (Impostazioni sede)" };

  const db = createAdminClient();
  // regola Meta: messaggi liberi solo entro 24 ore dall'ultimo messaggio del cliente
  const { data: ultimoIn } = await db
    .from("whatsapp_messages")
    .select("created_at")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .eq("direzione", "in")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!ultimoIn || Date.now() - new Date(ultimoIn.created_at).getTime() > 24 * 3600_000) {
    return { errore: "Sono passate più di 24 ore dall'ultimo messaggio del cliente: WhatsApp consente solo messaggi modello (template) approvati da Meta." };
  }

  let waId: string | null;
  try {
    waId = await inviaTestoSede(sede, telefono, testo);
  } catch (e) {
    return { errore: e instanceof Error ? e.message : "Invio non riuscito" };
  }
  const cli = await trovaClientePerWhatsapp(db, officeId, telefono, null);
  await db.from("whatsapp_messages").insert({
    office_id: officeId,
    client_id: cli?.id ?? null,
    wa_message_id: waId,
    telefono,
    direzione: "out",
    testo,
    inviato_da: profilo.id,
    stato_invio: "sent",
  });
  await db.from("whatsapp_messages").update({ da_gestire: false }).eq("office_id", officeId).eq("telefono", telefono).eq("da_gestire", true);
  revalidatePath(`/whatsapp/${telefono}`);
  revalidatePath("/whatsapp");
  return { ok: "Inviato" };
}

export async function segnaGestito(officeId: string, telefono: string) {
  await richiediProfilo();
  const supabase = await createClient();
  await supabase.from("whatsapp_messages").update({ da_gestire: false }).eq("office_id", officeId).eq("telefono", telefono).eq("da_gestire", true);
  revalidatePath(`/whatsapp/${telefono}`);
  revalidatePath("/whatsapp");
}

export async function rigeneraBozza(officeId: string, telefono: string) {
  await richiediProfilo();
  await verificaSede(officeId);
  const sede = await caricaSede(officeId);
  if (!sede) return { errore: "Sede non trovata" };
  const supabase = await createClient();
  const { data: storico } = await supabase
    .from("whatsapp_messages")
    .select("direzione, testo, tipo, created_at, client_id")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .order("created_at", { ascending: false })
    .limit(20);
  const clientId = storico?.find((s) => s.client_id)?.client_id ?? null;
  try {
    const r = await generaRispostaWhatsapp({
      nomeSede: sede.nome,
      istruzioniSede: sede.ai_istruzioni,
      contesto: await caricaContestoCliente(supabase, clientId, 25),
      conversazione: (storico ?? []).reverse().map((s) => ({
        direzione: s.direzione,
        data: new Date(s.created_at).toLocaleString("it-IT", { timeZone: "Europe/Rome" }),
        testo: (s.testo ?? "") + (s.tipo !== "text" ? ` [allegato: ${s.tipo}]` : ""),
      })),
      oggi: oggiISO(),
    });
    return { bozza: r.risposta, motivo: r.motivo };
  } catch (e) {
    return { errore: e instanceof AiNonConfigurata ? e.message : "Errore AI, riprova" };
  }
}

/** Associa la conversazione a un cliente esistente (e salva il numero in anagrafica se mancante). */
export async function associaACliente(officeId: string, telefono: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data: cli } = await supabase.from("clients").select("id, office_id, telefono, note_generali").eq("id", clientId).single();
  if (!cli || cli.office_id !== officeId) return { errore: "Cliente non valido per questa sede" };
  if (!cli.telefono) await supabase.from("clients").update({ telefono }).eq("id", clientId);
  else if (cli.telefono !== telefono && !cli.note_generali?.includes(telefono))
    // un cliente può scrivere da più numeri (il suo, del coniuge…): il numero resta annotato per riconoscerlo da solo
    await supabase
      .from("clients")
      .update({ note_generali: [cli.note_generali, `Altri numeri WhatsApp: +${telefono}`].filter(Boolean).join("\n") })
      .eq("id", clientId);
  const nuovi = await collegaChatAlCliente(createAdminClient(), officeId, telefono, clientId);
  if (nuovi.length)
    after(async () => {
      for (const id of nuovi)
        await analizzaDocumento(createAdminClient(), id, { sposta: true, rinomina: true, smista: true }).catch((e) =>
          console.error("[whatsapp] smistamento", e),
        );
    });
  revalidatePath(`/whatsapp/${telefono}`);
  return { ok: "Conversazione associata" };
}

export async function cercaClienti(q: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await queryClienti(supabase, q, false).select("id, nome, cognome, telefono, office_id").order("cognome").limit(10);
  return data ?? [];
}

/** Controlla con la sessione dell'utente (regole del database) che veda il cliente; restituisce la sua sede. */
async function clienteVisibile(clientId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("clients").select("id, office_id").eq("id", clientId).is("eliminato_at", null).maybeSingle();
  return data;
}

async function smistaDocumentiChat(ids: string[]) {
  for (const id of ids)
    await analizzaDocumento(createAdminClient(), id, { sposta: true, rinomina: true, smista: true }).catch((e) => console.error("[whatsapp] smistamento", e));
}

/**
 * Chat arrivata a una sede ma il cliente è di un'altra: la chat passa alla sede del cliente.
 * Le risposte partono comunque dal numero a cui il cliente ha scritto; i messaggi successivi vanno direttamente lì.
 */
export async function trasferisciChat(daSede: string, telefono: string, clientId: string) {
  const p = await richiediProfilo();
  await verificaSede(daSede);
  const cli = await clienteVisibile(clientId);
  if (!cli) return { errore: "Non lavori nella sede del cliente: chiedi alla sede centrale" };
  const db = createAdminClient();
  // il numero a cui ha scritto resta quello da cui rispondere
  await db.from("whatsapp_messages").update({ canale_office_id: daSede }).eq("office_id", daSede).eq("telefono", telefono).is("canale_office_id", null);
  await db.from("whatsapp_messages").update({ office_id: cli.office_id }).eq("office_id", daSede).eq("telefono", telefono);
  const nuovi = await collegaChatAlCliente(db, cli.office_id, telefono, clientId);
  if (nuovi.length) after(() => smistaDocumentiChat(nuovi));
  await db
    .from("audit_log")
    .insert({
      azione: "chat_trasferita_sede",
      entita: "clients",
      entita_id: clientId,
      office_id: cli.office_id,
      user_id: p.id,
      dettagli: { da: daSede, telefono },
    });
  revalidatePath("/whatsapp");
  return { ok: "Chat trasferita", url: `/whatsapp/${telefono}?sede=${cli.office_id}` };
}

/** Il cliente (con pratiche, documenti, diario…) passa nella sede a cui ha scritto; la chat si collega a lui. */
export async function spostaClienteQui(quiSede: string, telefono: string, clientId: string) {
  await richiediProfilo();
  await verificaSede(quiSede);
  if (!(await clienteVisibile(clientId))) return { errore: "Non lavori nella sede del cliente: chiedi alla sede centrale" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("sposta_cliente_sede", { cliente: clientId, sede: quiSede });
  if (error) return { errore: "Spostamento non riuscito: servono entrambe le sedi" };
  const nuovi = await collegaChatAlCliente(createAdminClient(), quiSede, telefono, clientId);
  if (nuovi.length) after(() => smistaDocumentiChat(nuovi));
  revalidatePath("/whatsapp");
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Cliente spostato in questa sede", url: `/whatsapp/${telefono}?sede=${quiSede}` };
}
