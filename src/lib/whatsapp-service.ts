import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiDisponibile, generaRispostaWhatsapp, AiRifiuto } from "@/lib/ai/claude";
import { soloConferma } from "@/lib/whatsapp-conferme";
import { caricaContestoCliente, oggiISO } from "@/lib/contesto";
import { analizzaDocumento, BUCKET, estensione, nomeFileSicuro, percorsoStorage } from "@/lib/documenti";
import { inviaTesto, scaricaMedia, testoDelMessaggio, type WaMessaggio, type WaStato } from "@/lib/whatsapp";
import { inviaTestoCallbell } from "@/lib/callbell";
import { trovaClientePerWhatsapp } from "@/lib/whatsapp-clienti";

/** Attesa prima di rispondere: se il cliente scrive più messaggi di fila si risponde una volta sola. */
const ATTESA_RAGGRUPPAMENTO_MS = Number(process.env.WHATSAPP_ATTESA_MS ?? 8000);
/** Non reinviare il messaggio di cortesia se lo studio ha già scritto di recente. */
const ORE_SILENZIO_CORTESIA = 6;
const MAX_AUTOMATICHE_ORA = 3;

export type Sede = {
  id: string;
  nome: string;
  wa_provider: string;
  wa_phone_number_id: string | null;
  wa_access_token: string | null;
  callbell_channel_uuid: string | null;
  callbell_api_token: string | null;
  ai_risposta_automatica: boolean;
  ai_istruzioni: string;
};

/** Dati della sede necessari a WhatsApp/AI, incluso il token (solo lato server). */
export async function caricaSede(officeId: string): Promise<Sede | null> {
  const db = createAdminClient();
  const { data } = await db
    .from("offices")
    .select(
      "id, nome, wa_provider, wa_phone_number_id, callbell_channel_uuid, ai_risposta_automatica, ai_istruzioni, office_secrets(wa_access_token, callbell_api_token)",
    )
    .eq("id", officeId)
    .single();
  if (!data) return null;
  const { office_secrets, ...resto } = data;
  return { ...resto, wa_access_token: office_secrets?.wa_access_token ?? null, callbell_api_token: office_secrets?.callbell_api_token ?? null };
}

/**
 * Sede di una chat con il canale da cui rispondere: di norma il suo, ma una chat trasferita da un'altra sede
 * risponde dal numero a cui il cliente ha scritto (canale_office_id dei suoi messaggi).
 */
export async function sedeConCanale(officeId: string, telefono: string): Promise<Sede | null> {
  const sede = await caricaSede(officeId);
  if (!sede) return null;
  const { data } = await createAdminClient()
    .from("whatsapp_messages")
    .select("canale_office_id")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .not("canale_office_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data?.canale_office_id || data.canale_office_id === officeId) return sede;
  const canale = await caricaSede(data.canale_office_id);
  if (!canale) return sede;
  return {
    ...sede,
    wa_provider: canale.wa_provider,
    wa_phone_number_id: canale.wa_phone_number_id,
    wa_access_token: canale.wa_access_token,
    callbell_channel_uuid: canale.callbell_channel_uuid,
    callbell_api_token: canale.callbell_api_token,
  };
}

/** La sede ha un canale WhatsApp utilizzabile per inviare? */
export function canaleConfigurato(sede: Sede) {
  if (sede.wa_provider === "callbell") return !!(sede.callbell_api_token || process.env.CALLBELL_API_TOKEN);
  return !!sede.wa_phone_number_id && !!(sede.wa_access_token || process.env.WHATSAPP_ACCESS_TOKEN);
}

/** Invia un testo al cliente con il canale della sede (Meta diretto o Callbell). Restituisce l'id del messaggio. */
export async function inviaTestoSede(sede: Sede, telefono: string, testo: string) {
  if (sede.wa_provider === "callbell") {
    const token = sede.callbell_api_token || process.env.CALLBELL_API_TOKEN;
    if (!token) throw new Error("Callbell non configurato: manca la chiave API");
    return inviaTestoCallbell({ token, a: telefono, testo, channelUuid: sede.callbell_channel_uuid });
  }
  if (!sede.wa_phone_number_id) throw new Error("Numero WhatsApp della sede non configurato");
  return inviaTesto({ phoneNumberId: sede.wa_phone_number_id, a: telefono, testo, tokenSede: sede.wa_access_token });
}

/** Allegato ricevuto, indipendente dal canale. */
export type Allegato = { scarica: () => Promise<{ buffer: Buffer; mime: string }>; filename: string | null; caption: string | null };

/** Messaggio in arrivo da Meta: trova la sede dal phone_number_id. */
export async function registraDaMeta(phoneNumberId: string, m: WaMessaggio, nomeProfilo?: string) {
  const db = createAdminClient();
  const { data: sede } = await db.from("offices").select("id").eq("wa_phone_number_id", phoneNumberId).maybeSingle();
  if (!sede) {
    console.warn(`[whatsapp] nessuna sede configurata per phone_number_id ${phoneNumberId}`);
    return null;
  }
  return registraInArrivo(sede.id, { idEsterno: m.id, telefono: m.from, nomeProfilo: nomeProfilo ?? null, tipo: m.type, testo: testoDelMessaggio(m) || null });
}

/** Allegato di un messaggio Meta (foto o documento). */
export function allegatoMeta(m: WaMessaggio, sedeToken: () => Promise<string | null>): Allegato | null {
  const media = m.image ?? m.document;
  if (!media) return null;
  return { scarica: async () => scaricaMedia(media.id, await sedeToken()), filename: media.filename ?? null, caption: media.caption ?? null };
}

export async function aggiornaStato(stato: WaStato) {
  const db = createAdminClient();
  await db.from("whatsapp_messages").update({ stato_invio: stato.status }).eq("wa_message_id", stato.id);
}

/** Salva un messaggio in arrivo e restituisce l'id del record (null se duplicato). */
export async function registraInArrivo(
  officeId: string,
  m: { idEsterno: string; telefono: string; nomeProfilo: string | null; tipo: string; testo: string | null; creatoIl?: string },
) {
  const db = createAdminClient();
  // telefono in anagrafica, altri telefoni nelle note, chat già collegata o tag dello studio nel nome del contatto
  let sedeChat = officeId;
  let cliente: { id: string } | null = await trovaClientePerWhatsapp(db, officeId, m.telefono, m.nomeProfilo);
  if (!cliente) {
    // chat già trasferita a un'altra sede: i nuovi messaggi arrivati a questo numero vanno lì
    const { data: trasferita } = await db
      .from("whatsapp_messages")
      .select("office_id, client_id")
      .eq("canale_office_id", officeId)
      .eq("telefono", m.telefono)
      .neq("office_id", officeId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (trasferita) {
      sedeChat = trasferita.office_id;
      cliente = trasferita.client_id ? { id: trasferita.client_id } : null;
    }
  }

  const riga = {
    office_id: sedeChat,
    client_id: cliente?.id ?? null,
    wa_message_id: m.idEsterno,
    telefono: m.telefono,
    nome_profilo: m.nomeProfilo,
    direzione: "in" as const,
    tipo: m.tipo,
    testo: m.testo,
    // messaggio recuperato in ritardo: conta l'ora in cui il cliente l'ha mandato
    ...(m.creatoIl ? { created_at: m.creatoIl } : {}),
    // created_at = istante di ricezione (precisione al microsecondo): il timestamp di
    // WhatsApp è al secondo e non basta a capire quale messaggio è arrivato per ultimo
  };
  let { data: msg, error } = await db
    .from("whatsapp_messages")
    .insert({ ...riga, canale_office_id: officeId })
    .select("id")
    .single();
  // database senza l'aggiornamento 24 (colonna del canale mancante): il messaggio si salva comunque
  if (error && (error.code === "42703" || error.code === "PGRST204"))
    ({ data: msg, error } = await db.from("whatsapp_messages").insert(riga).select("id").single());
  if (error || !msg) {
    if (error?.code === "23505") return null; // già ricevuto (i webhook vengono ritrasmessi)
    throw error ?? new Error("Messaggio non salvato");
  }
  return msg.id;
}

/** Elaborazione lenta (download allegati + AI), da eseguire dopo aver risposto 200 a Meta. */
export async function elaboraMessaggio(messageId: string, allegato: Allegato | null, opz: { recuperato?: boolean } = {}) {
  const db = createAdminClient();
  const { data: rec } = await db.from("whatsapp_messages").select("*").eq("id", messageId).single();
  if (!rec) return;
  const sede = await sedeConCanale(rec.office_id, rec.telefono);
  if (!sede) return;

  // 1. Allegati (foto e documenti) → archivio del cliente
  if (allegato) {
    try {
      await archiviaAllegato(sede, rec.id, rec.client_id, allegato);
    } catch (e) {
      console.error("[whatsapp] errore archiviazione allegato", e);
    }
  }

  // messaggio recuperato in ritardo (il webhook non l'aveva consegnato): niente risposta automatica fuori tempo,
  // resta da gestire per un operatore, salvo che lo studio abbia già risposto (es. dall'app Callbell)
  if (opz.recuperato) {
    if (rec.tipo === "text" && soloConferma(rec.testo)) return;
    const { count: risposte } = await db
      .from("whatsapp_messages")
      .select("id", { count: "exact", head: true })
      .eq("office_id", rec.office_id)
      .eq("telefono", rec.telefono)
      .eq("direzione", "out")
      .gt("created_at", rec.created_at);
    await db
      .from("whatsapp_messages")
      .update({ da_gestire: !risposte, ai_motivo: "Messaggio recuperato da Callbell (non era arrivato subito): controlla se serve rispondere" })
      .eq("id", rec.id);
    return;
  }

  // 2. Messaggi raggruppati: aspetta e verifica che questo sia ancora l'ultimo messaggio del cliente
  if (ATTESA_RAGGRUPPAMENTO_MS > 0) await new Promise((r) => setTimeout(r, ATTESA_RAGGRUPPAMENTO_MS));
  const { data: ultimo } = await db
    .from("whatsapp_messages")
    .select("id")
    .eq("office_id", sede.id)
    .eq("telefono", rec.telefono)
    .eq("direzione", "in")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (ultimo && ultimo.id !== rec.id) return; // risponderà l'elaborazione del messaggio più recente

  await rispondiConAi(sede, rec.id);
}

async function archiviaAllegato(sede: Sede, messageId: string, clientId: string | null, allegato: Allegato) {
  const db = createAdminClient();
  const { filename, caption } = allegato;
  const { buffer, mime } = await allegato.scarica();
  const nome = filename ? nomeFileSicuro(filename) : `whatsapp_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${estensione(mime)}`;

  if (!clientId) {
    // numero sconosciuto: il file resta "in sospeso" finché non si crea/associa l'anagrafica
    const path = `${sede.id}/non-associati/${crypto.randomUUID()}-${nome}`;
    await db.storage.from(BUCKET).upload(path, buffer, { contentType: mime });
    await db.from("whatsapp_messages").update({ media_path: path, media_mime: mime }).eq("id", messageId);
    return;
  }

  const path = percorsoStorage(sede.id, clientId, nome);
  const up = await db.storage.from(BUCKET).upload(path, buffer, { contentType: mime });
  if (up.error) throw up.error;
  const { data: cartellaWa } = await db.from("folders").select("id").eq("client_id", clientId).ilike("nome", "whatsapp").is("parent_id", null).maybeSingle();
  const { data: doc } = await db
    .from("documents")
    .insert({
      client_id: clientId,
      office_id: sede.id,
      folder_id: cartellaWa?.id ?? null,
      nome,
      storage_path: path,
      mime_type: mime,
      dimensione: buffer.length,
      origine: "whatsapp",
      ai_riepilogo: caption,
    })
    .select("id")
    .single();
  if (!doc) return;
  await db.from("whatsapp_messages").update({ document_id: doc.id, media_mime: mime }).eq("id", messageId);
  try {
    await analizzaDocumento(db, doc.id, { sposta: true, rinomina: true, smista: true, nota: caption });
  } catch (e) {
    console.error("[whatsapp] analisi AI documento fallita", e);
  }
}

async function rispondiConAi(sede: Sede, messageId: string) {
  const db = createAdminClient();
  const { data: rec } = await db.from("whatsapp_messages").select("*").eq("id", messageId).single();
  if (!rec) return;

  const daGestire = async (motivo: string, bozza: string | null = null, categoria: string | null = null) => {
    // se nel frattempo lo studio ha già risposto (es. da Callbell mentre l'AI analizzava), non resta «da gestire»
    const { count: risposte } = await db
      .from("whatsapp_messages")
      .select("id", { count: "exact", head: true })
      .eq("office_id", rec.office_id)
      .eq("telefono", rec.telefono)
      .eq("direzione", "out")
      .gt("created_at", rec.created_at);
    await db.from("whatsapp_messages").update({ da_gestire: !risposte, ai_motivo: motivo, ai_bozza: bozza, ai_categoria: categoria }).eq("id", rec.id);
  };

  if (!sede.ai_risposta_automatica) return daGestire("Risposta automatica disattivata per la sede");
  // conferme e ringraziamenti ("ok", "grazie", "merci", 👍): non serve rispondere, né in automatico né con un operatore
  if (rec.tipo === "text" && soloConferma(rec.testo)) {
    await db
      .from("whatsapp_messages")
      .update({ ai_categoria: "saluto_ringraziamento", ai_motivo: "Conferma del cliente: nessuna risposta necessaria" })
      .eq("id", rec.id);
    return;
  }
  if (!aiDisponibile()) return daGestire("AI non configurata");
  if (rec.tipo === "audio") return daGestire("Messaggio vocale: da ascoltare");
  if (!canaleConfigurato(sede)) return daGestire("Canale WhatsApp della sede non configurato");

  const contesto = await caricaContestoCliente(db, rec.client_id, 25);
  const { data: storico } = await db
    .from("whatsapp_messages")
    .select("direzione, testo, tipo, created_at, documents(nome, ai_tipo_documento)")
    .eq("office_id", sede.id)
    .eq("telefono", rec.telefono)
    .order("created_at", { ascending: false })
    .limit(20);
  const conversazione = (storico ?? []).reverse().map((s) => ({
    direzione: s.direzione,
    data: new Date(s.created_at).toLocaleString("it-IT", { timeZone: "Europe/Rome" }),
    testo: (s.testo ?? "") + (s.tipo !== "text" ? ` [allegato: ${s.tipo}${s.documents ? ` – ${s.documents.ai_tipo_documento ?? s.documents.nome}` : ""}]` : ""),
  }));

  let ris;
  try {
    ris = await generaRispostaWhatsapp({
      nomeSede: sede.nome,
      istruzioniSede: sede.ai_istruzioni,
      contesto,
      conversazione,
      oggi: oggiISO(),
    });
  } catch (e) {
    console.error("[whatsapp] errore AI", e);
    return daGestire(e instanceof AiRifiuto ? "L'AI non ha potuto rispondere a questo messaggio" : "Errore AI: rispondere manualmente");
  }

  // l'AI ha capito che il messaggio non chiede nulla: nessun messaggio al cliente
  if (ris.categoria === "saluto_ringraziamento" && !ris.risposta.trim()) {
    await db
      .from("whatsapp_messages")
      .update({ ai_categoria: ris.categoria, ai_motivo: ris.motivo || "Nessuna risposta necessaria" })
      .eq("id", rec.id);
    return;
  }

  // freno: al massimo MAX_AUTOMATICHE_ORA messaggi automatici all'ora nella stessa conversazione
  const { count: automaticheRecenti } = await db
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("office_id", sede.id)
    .eq("telefono", rec.telefono)
    .eq("direzione", "out")
    .eq("ai_gestito", true)
    .gte("created_at", new Date(Date.now() - 3600_000).toISOString());
  if ((automaticheRecenti ?? 0) >= MAX_AUTOMATICHE_ORA) {
    return daGestire("Troppi messaggi automatici in poco tempo: risponde un operatore", ris.risposta, ris.categoria);
  }

  if (ris.rispondi_automaticamente && ris.risposta.trim()) {
    try {
      const waId = await inviaTestoSede(sede, rec.telefono, ris.risposta);
      await db.from("whatsapp_messages").insert({
        office_id: sede.id,
        client_id: rec.client_id,
        wa_message_id: waId,
        telefono: rec.telefono,
        direzione: "out",
        testo: ris.risposta,
        ai_gestito: true,
        ai_categoria: ris.categoria,
        stato_invio: "sent",
      });
      await db
        .from("whatsapp_messages")
        .update({ ai_gestito: true, ai_categoria: ris.categoria, ai_motivo: ris.motivo, da_gestire: false })
        .eq("office_id", sede.id)
        .eq("telefono", rec.telefono)
        .eq("direzione", "in")
        .eq("da_gestire", false)
        .is("ai_categoria", null);
      await db.from("whatsapp_messages").update({ ai_gestito: true, ai_categoria: ris.categoria, ai_motivo: ris.motivo }).eq("id", rec.id);
    } catch (e) {
      console.error("[whatsapp] invio fallito", e);
      await daGestire("Invio automatico fallito: inviare manualmente", ris.risposta, ris.categoria);
    }
    return;
  }

  await daGestire(ris.motivo, ris.risposta, ris.categoria);

  // Messaggio di cortesia (solo se lo studio non ha scritto nelle ultime ore)
  if (ris.messaggio_attesa.trim()) {
    const da = new Date(Date.now() - ORE_SILENZIO_CORTESIA * 3600_000).toISOString();
    const { count } = await db
      .from("whatsapp_messages")
      .select("id", { count: "exact", head: true })
      .eq("office_id", sede.id)
      .eq("telefono", rec.telefono)
      .eq("direzione", "out")
      .gte("created_at", da);
    if (!count) {
      try {
        const waId = await inviaTestoSede(sede, rec.telefono, ris.messaggio_attesa);
        await db.from("whatsapp_messages").insert({
          office_id: sede.id,
          client_id: rec.client_id,
          wa_message_id: waId,
          telefono: rec.telefono,
          direzione: "out",
          testo: ris.messaggio_attesa,
          ai_gestito: true,
          ai_categoria: "cortesia",
          stato_invio: "sent",
        });
      } catch (e) {
        console.error("[whatsapp] invio cortesia fallito", e);
      }
    }
  }
}
