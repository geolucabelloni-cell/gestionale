"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo } from "@/lib/auth";
import { normalizzaTelefono } from "@/lib/telefono";
import { caricaContestoCliente, oggiISO } from "@/lib/contesto";
import { analizzaDocumento, BUCKET, percorsoStorage } from "@/lib/documenti";
import { applicaChecklistPredefinita } from "@/lib/checklist";
import { aggiornaConVersione } from "@/lib/concorrenza";
import { ETICHETTE_CLIENTE, ETICHETTE_PRATICA } from "@/lib/etichette-campi";
import { AiNonConfigurata, AiRifiuto, domandaSuCliente, estraiDatiDocumento, mimeSupportatoDaAi, riassuntoCliente, type DatiDocumento } from "@/lib/ai/claude";
import type { Database, Json } from "@/lib/database.types";

type Esito = { errore?: string; ok?: string; id?: string; conflitto?: boolean } | null;

/** office_id dei record figli viene sempre ricopiato dal cliente da un trigger nel database. */
const DA_TRIGGER = "00000000-0000-0000-0000-000000000000";

function messaggioErroreAi(e: unknown) {
  if (e instanceof AiNonConfigurata) return "AI non configurata (manca ANTHROPIC_API_KEY).";
  if (e instanceof AiRifiuto) return "L'AI non ha potuto elaborare questa richiesta.";
  console.error(e);
  return "Errore durante l'elaborazione AI. Riprova.";
}

async function log(azione: string, entita: string, entitaId: string | null, officeId: string | null, dettagli?: Json) {
  const supabase = await createClient();
  const p = await richiediProfilo();
  await supabase.from("audit_log").insert({ azione, entita, entita_id: entitaId, office_id: officeId, user_id: p.id, dettagli: dettagli ?? null });
}

// ---------------------------------------------------------------------
// Anagrafica
// ---------------------------------------------------------------------
const testo = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};

/** Valori dell'anagrafica letti dal modulo (usato anche per ricostruire il modulo originale). */
function datiCliente(f: FormData) {
  const nome = testo(f, "nome");
  const cognome = testo(f, "cognome");
  const dati: Database["public"]["Tables"]["clients"]["Update"] = {
    nome: nome ?? undefined,
    cognome: cognome ?? undefined,
    sesso: testo(f, "sesso"),
    data_nascita: testo(f, "data_nascita"),
    luogo_nascita: testo(f, "luogo_nascita"),
    cittadinanza: testo(f, "cittadinanza"),
    codice_fiscale: testo(f, "codice_fiscale")?.toUpperCase() ?? null,
    stato_civile: testo(f, "stato_civile"),
    telefono: normalizzaTelefono(testo(f, "telefono")),
    whatsapp_attivo: f.get("whatsapp_attivo") === "on",
    email: testo(f, "email")?.toLowerCase() ?? null,
    indirizzo: testo(f, "indirizzo"),
    citta: testo(f, "citta"),
    cap: testo(f, "cap"),
    lingua_preferita: testo(f, "lingua_preferita") ?? "it",
    passaporto_numero: testo(f, "passaporto_numero")?.toUpperCase() ?? null,
    passaporto_scadenza: testo(f, "passaporto_scadenza"),
    permesso_tipo: testo(f, "permesso_tipo"),
    permesso_numero: testo(f, "permesso_numero")?.toUpperCase() ?? null,
    permesso_scadenza: testo(f, "permesso_scadenza"),
    note_generali: testo(f, "note_generali"),
    consenso_privacy: f.get("consenso_privacy") === "on",
    tags: (testo(f, "tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  };
  if (dati.consenso_privacy && !testo(f, "consenso_privacy_data")) dati.consenso_privacy_data = oggiISO();
  else dati.consenso_privacy_data = testo(f, "consenso_privacy_data");
  return dati;
}

export async function salvaCliente(_: Esito, f: FormData): Promise<Esito> {
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const id = testo(f, "id");

  const nome = testo(f, "nome");
  const cognome = testo(f, "cognome");
  if (!nome || !cognome) return { errore: "Nome e cognome sono obbligatori" };

  const dati = datiCliente(f);

  let clientId = id;
  if (id) {
    const r = await aggiornaConVersione({ db: supabase, tabella: "clients", id, dati, f, calcolaOriginale: datiCliente, etichette: ETICHETTE_CLIENTE });
    if (r.errore) return { errore: r.errore, conflitto: r.conflitto };
    await log("modifica_cliente", "clients", id, null);
  } else {
    const officeId = profilo.ruolo === "admin_rete" ? (testo(f, "office_id") ?? profilo.office_id) : profilo.office_id;
    if (!officeId) return { errore: "Seleziona la sede del cliente" };
    const { data, error } = await supabase
      .from("clients")
      .insert({ ...dati, nome, cognome, office_id: officeId, created_by: profilo.id })
      .select("id")
      .single();
    if (error || !data) return { errore: "Creazione non riuscita: " + (error?.message ?? "") };
    clientId = data.id;
    await log("crea_cliente", "clients", clientId, officeId);
  }

  if (clientId && dati.telefono) await associaMessaggiWhatsapp(clientId);
  revalidatePath("/clienti");
  redirect(`/clienti/${clientId}`);
}

/**
 * Collega al cliente i messaggi WhatsApp arrivati dal suo numero prima che avesse
 * un'anagrafica, e sposta gli eventuali allegati nella sua cartella WhatsApp.
 */
export async function associaMessaggiWhatsapp(clientId: string) {
  const supabase = await createClient();
  // verifica accesso con la sessione dell'utente (RLS)
  const { data: cli } = await supabase.from("clients").select("id, office_id, telefono").eq("id", clientId).single();
  if (!cli?.telefono) return;
  const admin = createAdminClient();
  const { data: orfani } = await admin
    .from("whatsapp_messages")
    .select("id, media_path, media_mime, created_at, testo")
    .eq("office_id", cli.office_id)
    .eq("telefono", cli.telefono)
    .is("client_id", null);
  if (!orfani?.length) return;

  const { data: cartellaWa } = await admin.from("folders").select("id").eq("client_id", clientId).ilike("nome", "whatsapp").is("parent_id", null).maybeSingle();
  for (const m of orfani) {
    let documentId: string | null = null;
    if (m.media_path) {
      const nome = m.media_path
        .split("/")
        .pop()!
        .replace(/^[0-9a-f-]{36}-/, "");
      const nuovo = percorsoStorage(cli.office_id, clientId, nome);
      const mv = await admin.storage.from(BUCKET).move(m.media_path, nuovo);
      if (!mv.error) {
        const { data: doc } = await admin
          .from("documents")
          .insert({
            client_id: clientId,
            office_id: cli.office_id,
            folder_id: cartellaWa?.id ?? null,
            nome,
            storage_path: nuovo,
            mime_type: m.media_mime,
            origine: "whatsapp",
          })
          .select("id")
          .single();
        documentId = doc?.id ?? null;
      }
    }
    await admin
      .from("whatsapp_messages")
      .update({ client_id: clientId, ...(documentId ? { document_id: documentId, media_path: null } : {}) })
      .eq("id", m.id);
    // ora che si sa di chi è, il documento va nella cartella e nella pratica giuste (dopo la risposta)
    if (documentId) {
      const id = documentId;
      after(() =>
        analizzaDocumento(createAdminClient(), id, { sposta: true, rinomina: true, smista: true, nota: m.testo }).catch((e) =>
          console.error("[whatsapp] smistamento", e),
        ),
      );
    }
  }
}

export async function eliminaCliente(clientId: string) {
  const profilo = await richiediProfilo();
  if (profilo.ruolo === "operatore") return { errore: "Solo il titolare può eliminare un cliente" };
  const supabase = await createClient();
  // nel cestino per 30 giorni, con diario, pratiche, documenti e pagamenti (registro nel database)
  const { error } = await supabase.rpc("cestina_cliente", { cliente: clientId });
  if (error) return { errore: "Eliminazione non riuscita" };
  revalidatePath("/clienti");
  revalidatePath("/cestino");
  redirect("/clienti?cestinato=1");
}

// ---------------------------------------------------------------------
// Diario
// ---------------------------------------------------------------------
export async function aggiungiNota(_: Esito, f: FormData): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const clientId = String(f.get("client_id"));
  const t = String(f.get("testo") ?? "").trim();
  if (!t) return { errore: "Scrivi il testo della nota" };
  const { data: nuova, error } = await supabase
    .from("client_notes")
    .insert({
      client_id: clientId,
      office_id: DA_TRIGGER,
      numero: 0, // assegnato dal trigger (progressivo per cliente)
      testo: t,
      data_visita: testo(f, "data_visita") ?? oggiISO(),
      rettifica_di: testo(f, "rettifica_di"),
      case_id: testo(f, "case_id"),
    })
    .select("id")
    .single();
  if (error) return { errore: "Nota non salvata: " + error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Nota aggiunta", id: nuova.id };
}

/** Collega una nota a un'altra pratica (o a «Generale» con null). Il testo della nota non cambia. */
export async function spostaNota(noteId: string, caseId: string | null, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { error } = await supabase.rpc("sposta_nota_pratica", { nota: noteId, pratica: caseId as string });
  if (error) return { errore: "Spostamento non riuscito" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Nota spostata" };
}

/** Collega un documento a una pratica (o ai documenti personali con null). */
export async function spostaDocumentoPratica(documentId: string, caseId: string | null, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data, error } = await supabase.from("documents").update({ case_id: caseId }).eq("id", documentId).select("id");
  if (error || !data?.length) return { errore: "Spostamento non riuscito" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Documento spostato" };
}

export async function eliminaNota(noteId: string, clientId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("client_notes").delete().eq("id", noteId);
  if (error) return { errore: error.message };
  await log("elimina_nota", "client_notes", noteId, null);
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Nota eliminata" };
}

// ---------------------------------------------------------------------
// Pratiche
// ---------------------------------------------------------------------
function datiPratica(f: FormData) {
  return {
    tipo: testo(f, "tipo"),
    stato: (testo(f, "stato") ?? "aperta") as Database["public"]["Enums"]["stato_pratica"],
    descrizione: testo(f, "descrizione"),
    data_apertura: testo(f, "data_apertura") ?? oggiISO(),
    prossima_scadenza: testo(f, "prossima_scadenza"),
    riferimento_esterno: testo(f, "riferimento_esterno"),
  };
}

export async function salvaPratica(_: Esito, f: FormData): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const id = testo(f, "id");
  const clientId = String(f.get("client_id"));
  const tipo = testo(f, "tipo");
  if (!tipo) return { errore: "Indica il tipo di pratica" };
  const dati = { ...datiPratica(f), tipo };
  let nuovaId: string | undefined;
  if (id) {
    const r = await aggiornaConVersione({ db: supabase, tabella: "cases", id, dati, f, calcolaOriginale: datiPratica, etichette: ETICHETTE_PRATICA });
    if (r.errore) return { errore: r.errore, conflitto: r.conflitto };
  } else {
    const { data: nuova, error } = await supabase
      .from("cases")
      .insert({ ...dati, client_id: clientId, office_id: DA_TRIGGER })
      .select("id")
      .single();
    if (error) return { errore: error.message };
    // checklist documenti predefinita per questo tipo di pratica
    await applicaChecklistPredefinita(supabase, nuova.id, tipo);
    nuovaId = nuova.id;
  }
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Pratica salvata", id: nuovaId };
}

/** Sposta la pratica nel cestino: resta recuperabile per 30 giorni. */
export async function eliminaPratica(id: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { error } = await supabase.rpc("cestina_pratica", { pratica: id });
  if (error) return { errore: "Eliminazione non riuscita" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Pratica spostata nel cestino" };
}

// ---------------------------------------------------------------------
// Cartelle e documenti
// ---------------------------------------------------------------------
export async function creaCartella(clientId: string, parentId: string | null, nome: string) {
  const supabase = await createClient();
  const n = nome.trim();
  if (!n) return { errore: "Nome cartella vuoto" };
  const { error } = await supabase.from("folders").insert({ client_id: clientId, parent_id: parentId, nome: n, office_id: DA_TRIGGER });
  if (error) return { errore: error.code === "23505" ? "Esiste già una cartella con questo nome" : error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Cartella creata" };
}

export async function rinominaCartella(id: string, clientId: string, nome: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("folders").update({ nome: nome.trim() }).eq("id", id);
  if (error) return { errore: error.code === "23505" ? "Esiste già una cartella con questo nome" : error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Cartella rinominata" };
}

export async function eliminaCartella(id: string, clientId: string) {
  const supabase = await createClient();
  const { data: tutte } = await supabase.from("folders").select("id, parent_id").eq("client_id", clientId);
  // raccoglie la cartella e tutte le sottocartelle
  const ids = new Set([id]);
  let cambiato = true;
  while (cambiato) {
    cambiato = false;
    for (const f of tutte ?? []) {
      if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) {
        ids.add(f.id);
        cambiato = true;
      }
    }
  }
  const { count } = await supabase
    .from("documents")
    .select("id", { count: "exact", head: true })
    .in("folder_id", [...ids]);
  if (count) return { errore: "La cartella contiene documenti: spostali o eliminali prima" };
  const { error } = await supabase.from("folders").delete().eq("id", id);
  if (error) return { errore: error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Cartella eliminata" };
}

export async function registraDocumento(input: {
  clientId: string;
  caseId?: string | null;
  folderId: string | null;
  nome: string;
  storagePath: string;
  mime: string;
  dimensione: number;
  analizzaConAi: boolean;
}) {
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .insert({
      client_id: input.clientId,
      case_id: input.caseId ?? null,
      office_id: DA_TRIGGER,
      folder_id: input.folderId,
      nome: input.nome,
      storage_path: input.storagePath,
      mime_type: input.mime,
      dimensione: input.dimensione,
      uploaded_by: profilo.id,
    })
    .select("id")
    .single();
  if (error || !data) {
    await supabase.storage.from(BUCKET).remove([input.storagePath]);
    return { errore: error?.message ?? "Errore" };
  }
  if (input.analizzaConAi && mimeSupportatoDaAi(input.mime)) {
    try {
      // l'utente ha scelto la cartella: l'AI aggiunge solo tipo e riepilogo
      await analizzaDocumento(supabase, data.id, { sposta: !input.folderId });
    } catch (e) {
      console.error(e);
    }
  }
  revalidatePath(`/clienti/${input.clientId}`);
  return { ok: "Caricato" };
}

export async function analizzaDocumentoAi(documentId: string, clientId: string) {
  const supabase = await createClient();
  try {
    const r = await analizzaDocumento(supabase, documentId, { sposta: false });
    if (!r) return { errore: "Formato non analizzabile (servono PDF o immagini) o AI non configurata" };
    revalidatePath(`/clienti/${clientId}`);
    return { ok: `${r.tipo_documento}: ${r.riepilogo}`, cartella: r.cartella_suggerita };
  } catch (e) {
    return { errore: messaggioErroreAi(e) };
  }
}

export async function spostaDocumento(documentId: string, folderId: string | null, clientId: string) {
  const supabase = await createClient();
  await supabase.from("documents").update({ folder_id: folderId }).eq("id", documentId);
  revalidatePath(`/clienti/${clientId}`);
}

export async function rinominaDocumento(documentId: string, nome: string, clientId: string) {
  const supabase = await createClient();
  if (!nome.trim()) return;
  await supabase.from("documents").update({ nome: nome.trim() }).eq("id", documentId);
  revalidatePath(`/clienti/${clientId}`);
}

/** Sposta il documento nel cestino: resta recuperabile per 30 giorni. */
export async function eliminaDocumento(documentId: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { error } = await supabase.rpc("cestina_documento", { documento: documentId });
  if (error) return { errore: "Eliminazione non riuscita" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Documento spostato nel cestino" };
}

export async function ripristinaDocumento(documentId: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { error } = await supabase.rpc("ripristina_documento", { documento: documentId });
  if (error) return { errore: "Ripristino non riuscito" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Documento ripristinato" };
}

// ---------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------
/** Riassunto di tutto il diario: generato dall'AI e salvato nella scheda del cliente. */
export async function aiRiassunto(clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  try {
    const ctx = await caricaContestoCliente(supabase, clientId, 1000, true);
    const testoRiassunto = await riassuntoCliente(ctx, oggiISO());
    const { error } = await supabase
      .from("clients")
      .update({ ai_riassunto: testoRiassunto, ai_riassunto_at: new Date().toISOString(), ai_riassunto_note: ctx.note.length })
      .eq("id", clientId);
    if (error) return { errore: "Riassunto creato ma non salvato: " + error.message, testo: testoRiassunto };
    revalidatePath(`/clienti/${clientId}`);
    return { testo: testoRiassunto };
  } catch (e) {
    return { errore: messaggioErroreAi(e) };
  }
}

export async function aiDomanda(clientId: string, domanda: string) {
  await richiediProfilo();
  if (!domanda.trim()) return { errore: "Scrivi una domanda" };
  const supabase = await createClient();
  try {
    const ctx = await caricaContestoCliente(supabase, clientId, 1000, true);
    return { testo: await domandaSuCliente(ctx, domanda, oggiISO()) };
  } catch (e) {
    return { errore: messaggioErroreAi(e) };
  }
}

export async function aiEstraiDaDocumento(f: FormData): Promise<{ dati?: DatiDocumento; errore?: string }> {
  await richiediProfilo();
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { errore: "Seleziona un file" };
  if (!mimeSupportatoDaAi(file.type)) return { errore: "Carica una foto (JPG/PNG) o un PDF" };
  try {
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    return { dati: await estraiDatiDocumento(base64, file.type) };
  } catch (e) {
    return { errore: messaggioErroreAi(e) };
  }
}

// ---------------------------------------------------------------------
// Checklist documenti della pratica
// ---------------------------------------------------------------------
export async function caricaChecklistPredefinita(caseId: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data: pratica } = await supabase.from("cases").select("tipo").eq("id", caseId).single();
  if (!pratica) return { errore: "Pratica non trovata" };
  const n = await applicaChecklistPredefinita(supabase, caseId, pratica.tipo);
  revalidatePath(`/clienti/${clientId}`);
  return n
    ? { ok: `${n} documenti aggiunti` }
    : { errore: `Nessuna checklist predefinita per "${pratica.tipo}". Aggiungi le voci a mano o creala in Modelli.` };
}

export async function segnaVoceChecklist(id: string, fatto: boolean, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  await supabase.from("case_checklist").update({ fatto }).eq("id", id);
  revalidatePath(`/clienti/${clientId}`);
}

export async function aggiungiVoceChecklist(caseId: string, voce: string, clientId: string) {
  await richiediProfilo();
  if (!voce.trim()) return;
  const supabase = await createClient();
  const { data: ultima } = await supabase
    .from("case_checklist")
    .select("ordine")
    .eq("case_id", caseId)
    .order("ordine", { ascending: false })
    .limit(1)
    .maybeSingle();
  await supabase.from("case_checklist").insert({ case_id: caseId, office_id: DA_TRIGGER, voce: voce.trim(), ordine: (ultima?.ordine ?? 0) + 1 });
  revalidatePath(`/clienti/${clientId}`);
}

export async function eliminaVoceChecklist(id: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  await supabase.from("case_checklist").delete().eq("id", id);
  revalidatePath(`/clienti/${clientId}`);
}

/** Collega un documento dell'archivio alla voce (e la segna come consegnata). */
export async function collegaDocumentoVoce(id: string, documentId: string | null, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  await supabase
    .from("case_checklist")
    .update(documentId ? { document_id: documentId, fatto: true } : { document_id: null })
    .eq("id", id);
  revalidatePath(`/clienti/${clientId}`);
}
