import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { BUCKET } from "@/lib/documenti";
import { copiaDati, copiaDocumenti } from "@/lib/backup-notturno";
import { BUCKET_PEC } from "@/lib/pec/elabora";

type Db = SupabaseClient<Database>;

export type EsitoSvuota = { errore?: string; backup?: string; clienti?: number; documenti?: number; pec?: number; altro?: number };

/** Tutti i valori di una colonna per la sede, a pagine (il database ne restituisce al massimo 1000 per volta). */
async function tutti(admin: Db, tabella: "clients" | "documents" | "pec_messaggi", colonna: string, officeId: string): Promise<string[]> {
  const out: string[] = [];
  for (let da = 0; ; da += 1000) {
    const { data, error } = await (admin.from(tabella) as unknown as ReturnType<Db["from"]>)
      .select(`id, ${colonna}`)
      .eq("office_id", officeId)
      .order("id")
      .range(da, da + 999);
    if (error) throw new Error(error.message);
    const righe = (data ?? []) as unknown as Record<string, string | null>[];
    for (const r of righe) if (r[colonna]) out.push(r[colonna]!);
    if (righe.length < 1000) break;
  }
  return out;
}

/**
 * Svuota i dati di lavoro di una sede per ripetere l'importazione da zero.
 * Restano: sede, utenti, modelli, impostazioni (WhatsApp, Callbell, PEC). Si cancellano: clienti con tutto il loro
 * contenuto (pratiche, diario, documenti, pagamenti, agenda, attività, pipeline), messaggi WhatsApp e PEC.
 *
 * Prima fa una copia: tutti i dati in uno ZIP nello spazio di backup e i documenti non ancora copiati.
 * Se i documenti caricati nel gestionale (non quelli arrivati da TeamSystem, che sono nel backup di TeamSystem)
 * non sono ancora tutti copiati, si ferma senza cancellare nulla: si riprova e la copia riprende da dove era arrivata.
 * Le copie nello spazio di backup NON vengono cancellate.
 */
export async function svuotaSede(admin: Db, officeId: string, utente: string, secondiCopia = 150): Promise<EsitoSvuota> {
  // 1. copia di sicurezza
  const adesso = new Date();
  const backup = await copiaDati(admin, adesso, `prima-di-svuotare-${adesso.toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
  await copiaDocumenti(admin, Date.now() + secondiCopia * 1000);
  const { count: daCopiare } = await admin
    .from("documents")
    .select("id", { count: "exact", head: true })
    .eq("office_id", officeId)
    .is("backup_at", null)
    .neq("origine", "teamsystem");
  if (daCopiare)
    return {
      backup,
      errore: `La copia di sicurezza dei documenti non è ancora completa (ne mancano ${daCopiare}). Non è stato cancellato nulla: riprova tra un minuto, la copia riprende da dove era arrivata.`,
    };

  // 2. file (solo dagli spazi di lavoro; le copie nel backup restano)
  const percorsiDoc = await tutti(admin, "documents", "storage_path", officeId);
  for (let i = 0; i < percorsiDoc.length; i += 500) {
    const r = await admin.storage.from(BUCKET).remove(percorsiDoc.slice(i, i + 500));
    if (r.error) return { backup, errore: "File non rimossi: " + r.error.message };
  }
  const percorsiPec = await tutti(admin, "pec_messaggi", "storage_path", officeId);
  for (let i = 0; i < percorsiPec.length; i += 500) await admin.storage.from(BUCKET_PEC).remove(percorsiPec.slice(i, i + 500));

  // 3. righe: i clienti a blocchi (pratiche, diario, documenti, pagamenti, agenda, attività, pipeline seguono a cascata)
  const idClienti = await tutti(admin, "clients", "id", officeId);
  for (let i = 0; i < idClienti.length; i += 200) {
    const { error } = await admin
      .from("clients")
      .delete()
      .in("id", idClienti.slice(i, i + 200));
    if (error) return { backup, errore: `Cancellazione interrotta dopo ${i} clienti: ${error.message}. Puoi ripetere il comando.` };
  }
  let altro = 0;
  for (const t of ["documents", "tasks", "appointments", "opportunita", "whatsapp_messages", "pec_messaggi"] as const) {
    const { count, error } = await admin.from(t).delete({ count: "exact" }).eq("office_id", officeId);
    if (error) return { backup, errore: `Cancellazione di ${t}: ${error.message}` };
    altro += count ?? 0;
  }
  // la casella PEC verrà riletta (dalla data impostata) e le PEC collegate ai clienti importati di nuovo
  await admin.from("office_secrets").update({ pec_uid_arrivo: 0, pec_uid_inviate: 0 }).eq("office_id", officeId);
  await admin.from("offices").update({ pec_ultimo_controllo: null }).eq("id", officeId);
  await admin.from("audit_log").insert({
    azione: "svuota_sede",
    entita: "offices",
    entita_id: officeId,
    office_id: officeId,
    user_id: utente,
    dettagli: { backup, clienti: idClienti.length, documenti: percorsiDoc.length, pec: percorsiPec.length },
  });
  return { backup, clienti: idClienti.length, documenti: percorsiDoc.length, pec: percorsiPec.length, altro };
}
