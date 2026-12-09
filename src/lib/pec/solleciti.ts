import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import { BUCKET } from "@/lib/documenti";
import { aggiungiGiorni, oggiRoma } from "@/lib/tempo";
import type { Casella } from "./casella";
import { apriCasellaSede } from "./elabora";

type Db = SupabaseClient<Database>;

/** Solleciti attivi con invio previsto entro oggi. */
export async function sollecitiInScadenza(db: Db, officeId?: string) {
  let q = db
    .from("pec_solleciti")
    .select("*, clients(nome, cognome), cases(tipo)")
    .eq("attivo", true)
    .lte("prossimo_invio", oggiRoma())
    .order("prossimo_invio");
  if (officeId) q = q.eq("office_id", officeId);
  return (await q).data ?? [];
}

/**
 * Invia un sollecito via PEC: allegati dai documenti, registrazione dell'invio
 * (le ricevute di accettazione e consegna si collegheranno da sole), nota nel diario, prossimo invio.
 */
export async function inviaSollecito(admin: Db, sollecitoId: string, opz: { casella?: Casella; mittente?: string; utente?: string | null } = {}) {
  const { data: s } = await admin.from("pec_solleciti").select("*").eq("id", sollecitoId).single();
  if (!s || !s.attivo) return { errore: "Sollecito non attivo" };

  let casella = opz.casella;
  let mittente = opz.mittente ?? null;
  let daChiudere: Casella | null = null;
  if (!casella) {
    const aperta = await apriCasellaSede(admin, s.office_id);
    if (!aperta) return { errore: "Casella PEC della sede non configurata" };
    casella = daChiudere = aperta.casella;
    mittente = aperta.indirizzo;
  }
  try {
    const { data: docs } = s.allegati.length
      ? await admin.from("documents").select("id, nome, mime_type, storage_path").in("id", s.allegati).is("eliminato_at", null)
      : { data: [] as { id: string; nome: string; mime_type: string | null; storage_path: string }[] };
    const allegati: { nome: string; mime: string; contenuto: Buffer }[] = [];
    for (const d of docs ?? []) {
      const { data: file, error } = await admin.storage.from(BUCKET).download(d.storage_path);
      if (error || !file) return { errore: `Allegato non disponibile: ${d.nome}` };
      allegati.push({ nome: d.nome, mime: d.mime_type ?? "application/octet-stream", contenuto: Buffer.from(await file.arrayBuffer()) });
    }

    const messageId = await casella.invia({ a: s.destinatario, oggetto: s.oggetto, testo: s.testo, allegati });
    const adesso = new Date().toISOString();
    await admin.from("pec_messaggi").insert({
      office_id: s.office_id,
      direzione: "out",
      tipo: "inviata",
      message_id: messageId,
      mittente,
      destinatari: [s.destinatario],
      oggetto: s.oggetto,
      testo: s.testo,
      data: adesso,
      allegati: allegati.map((a) => ({ nome: a.nome, mime: a.mime, dimensione: a.contenuto.length })) as unknown as NonNullable<Json>,
      client_id: s.client_id,
      case_id: s.case_id,
      smistamento: "automatica",
      sollecito_id: s.id,
    });
    await admin.from("client_notes").insert({
      office_id: s.office_id,
      client_id: s.client_id,
      case_id: s.case_id,
      numero: 0,
      testo: `[PEC inviata a ${s.destinatario}] Sollecito n. ${s.invii + 1}: ${s.oggetto}${allegati.length ? `\nAllegati: ${allegati.map((a) => a.nome).join(", ")}` : ""}`,
      origine: "sistema",
      author_id: opz.utente ?? null,
    });
    await admin
      .from("pec_solleciti")
      .update({ invii: s.invii + 1, ultimo_invio: adesso, prossimo_invio: aggiungiGiorni(oggiRoma(), s.intervallo_giorni) })
      .eq("id", s.id);
    return { ok: `Sollecito inviato a ${s.destinatario}` };
  } catch (e) {
    return { errore: "Invio non riuscito: " + (e instanceof Error ? e.message : String(e)) };
  } finally {
    await daChiudere?.chiudi();
  }
}

/** Orario d'ufficio (lun–ven 8–19, ora italiana): i solleciti automatici partono solo allora. */
export function inOrarioUfficio(adesso = new Date()) {
  const parti = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", weekday: "short", hour: "numeric", hour12: false }).formatToParts(adesso);
  const giorno = parti.find((p) => p.type === "weekday")?.value ?? "";
  const ora = Number(parti.find((p) => p.type === "hour")?.value ?? 0);
  return !/^(sab|dom)/i.test(giorno) && ora >= 8 && ora < 19;
}

/** Invia i solleciti automatici in scadenza (quelli «con conferma» aspettano l'operatore). */
export function inviaAutomatici(admin: Db, officeId: string, mittente: string | null) {
  return async (casella: Casella) => {
    if (!inOrarioUfficio()) return 0;
    const dovuti = (await sollecitiInScadenza(admin, officeId)).filter((s) => s.modalita === "automatico");
    let inviati = 0;
    for (const s of dovuti) if ((await inviaSollecito(admin, s.id, { casella, mittente: mittente ?? undefined })).ok) inviati++;
    return inviati;
  };
}
