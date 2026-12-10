"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo, type Profilo } from "@/lib/auth";
import { cifra } from "@/lib/cifratura";
import { oggiRoma, aggiungiGiorni } from "@/lib/tempo";
import { apriCasellaSede, assegna, controllaPec, riprovaSmistamento } from "@/lib/pec/elabora";
import { inviaAutomatici, inviaSollecito } from "@/lib/pec/solleciti";

type Esito = { errore?: string; ok?: string } | null;
const t = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const DA_TRIGGER = "00000000-0000-0000-0000-000000000000"; // office_id ricopiato dal cliente da un trigger
const puoGestireSede = (p: Profilo, officeId: string) => p.ruolo === "admin_rete" || (p.ruolo === "titolare" && p.office_id === officeId);

function aggiorna() {
  revalidatePath("/pec");
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------
// Casella PEC della sede (Impostazioni)
// ---------------------------------------------------------------------
export async function salvaCasellaPec(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  const officeId = t(f, "office_id");
  if (!puoGestireSede(p, officeId)) return { errore: "Solo il titolare o la sede centrale possono configurare la PEC" };
  const admin = createAdminClient();
  const indirizzo = t(f, "pec_indirizzo").toLowerCase();
  if (!indirizzo) {
    await admin.from("offices").update({ pec_indirizzo: null, pec_errore: null }).eq("id", officeId);
    await admin.from("office_secrets").update({ pec_password_cifrata: null }).eq("office_id", officeId);
    revalidatePath("/impostazioni");
    return { ok: "Casella PEC scollegata" };
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(indirizzo)) return { errore: "Indirizzo PEC non valido" };
  const dal = t(f, "pec_leggi_dal") || oggiRoma();
  const { data: prima } = await admin.from("offices").select("pec_indirizzo, pec_leggi_dal").eq("id", officeId).single();
  const { error } = await admin
    .from("offices")
    .update({
      pec_indirizzo: indirizzo,
      pec_imap_host: t(f, "pec_imap_host") || null,
      pec_smtp_host: t(f, "pec_smtp_host") || null,
      pec_leggi_dal: dal,
      pec_errore: null,
      pec_ultimo_controllo: null,
    })
    .eq("id", officeId);
  if (error) return { errore: error.message };
  const password = String(f.get("pec_password") ?? "");
  const ricomincia = prima?.pec_indirizzo !== indirizzo || prima?.pec_leggi_dal !== dal;
  const segreti = {
    office_id: officeId,
    ...(password ? { pec_password_cifrata: cifra(password) } : {}),
    ...(ricomincia ? { pec_uid_arrivo: 0, pec_uid_inviate: 0 } : {}),
  };
  if (Object.keys(segreti).length > 1) {
    const { error: e2 } = await admin.from("office_secrets").upsert(segreti, { onConflict: "office_id" });
    if (e2) return { errore: e2.message };
  }
  await admin
    .from("audit_log")
    .insert({ azione: "configura_pec", entita: "offices", entita_id: officeId, office_id: officeId, user_id: p.id, dettagli: { indirizzo } });
  revalidatePath("/impostazioni");
  return { ok: "Casella PEC salvata" };
}

export async function provaCasellaPec(officeId: string): Promise<Esito> {
  const p = await richiediProfilo();
  if (!puoGestireSede(p, officeId)) return { errore: "Non autorizzato" };
  try {
    const aperta = await apriCasellaSede(createAdminClient(), officeId);
    if (!aperta) return { errore: "Inserisci indirizzo e password della casella" };
    await aperta.casella.chiudi();
    return { ok: "Collegamento riuscito" };
  } catch (e) {
    return { errore: "Collegamento non riuscito: " + (e instanceof Error ? e.message : String(e)) };
  }
}

// ---------------------------------------------------------------------
// Controllo della posta e smistamento
// ---------------------------------------------------------------------
export async function controllaOra(): Promise<Esito> {
  const p = await richiediProfilo();
  if (!p.office_id) return { errore: "Nessuna sede" };
  const admin = createAdminClient();
  const { data: sede } = await admin.from("offices").select("pec_indirizzo").eq("id", p.office_id).single();
  const r = await controllaPec(admin, p.office_id, { forza: true, inviaAutomatici: inviaAutomatici(admin, p.office_id, sede?.pec_indirizzo ?? null) });
  aggiorna();
  if (r.errore) return { errore: "Controllo non riuscito: " + r.errore };
  if (r.saltato) return { errore: "Casella PEC non configurata (Impostazioni → PEC)" };
  return {
    ok: `Letti ${r.letti} messaggi: ${r.smistati} assegnati alle pratiche, ${r.daSmistare} da smistare${r.solleciti ? `, ${r.solleciti} solleciti inviati` : ""}`,
  };
}

export async function riprovaAbbinamento(): Promise<Esito> {
  const p = await richiediProfilo();
  if (!p.office_id) return { errore: "Nessuna sede" };
  const r = await riprovaSmistamento(createAdminClient(), p.office_id);
  aggiorna();
  return {
    ok: `Riprovate ${r.provate} PEC: ${r.assegnate} assegnate in automatico${r.rimaste ? `, ${r.rimaste} ancora da smistare${r.provate < r.rimaste + r.assegnate ? " (premi di nuovo per continuare)" : ""}` : ""}`,
  };
}

export async function assegnaPec(pecId: string, clientId: string, caseId: string | null): Promise<Esito> {
  const p = await richiediProfilo();
  const supabase = await createClient();
  // visibilità verificata con i permessi dell'utente
  const [{ data: rec }, { data: cli }] = await Promise.all([
    supabase.from("pec_messaggi").select("id, office_id").eq("id", pecId).maybeSingle(),
    supabase.from("clients").select("id, office_id").eq("id", clientId).maybeSingle(),
  ]);
  if (!rec || !cli) return { errore: "PEC o cliente non trovati" };
  if (rec.office_id !== cli.office_id) return { errore: "Il cliente è di un'altra sede" };
  try {
    await assegna(createAdminClient(), pecId, clientId, caseId, { utente: p.id });
  } catch (e) {
    return { errore: e instanceof Error ? e.message : "Assegnazione non riuscita" };
  }
  aggiorna();
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "PEC assegnata" };
}

export async function ignoraPec(pecId: string): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase.from("pec_messaggi").update({ smistamento: "ignorata" }).eq("id", pecId).select("id");
  if (!data?.length) return { errore: "Non trovata" };
  aggiorna();
  return { ok: "PEC ignorata" };
}

export async function praticheCliente(clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase.from("cases").select("id, tipo, stato").eq("client_id", clientId).order("data_apertura", { ascending: false });
  return data ?? [];
}

// ---------------------------------------------------------------------
// Solleciti
// ---------------------------------------------------------------------
export async function salvaSollecito(_: Esito, f: FormData): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const id = t(f, "id");
  const intervallo = Math.round(Number(t(f, "intervallo_giorni") || 21));
  const dati = {
    destinatario: t(f, "destinatario").toLowerCase(),
    oggetto: t(f, "oggetto"),
    testo: String(f.get("testo") ?? "").trim(),
    allegati: f.getAll("allegati").map(String).filter(Boolean),
    intervallo_giorni: intervallo,
    prossimo_invio: t(f, "prossimo_invio") || aggiungiGiorni(oggiRoma(), intervallo),
    modalita: t(f, "modalita") === "automatico" ? "automatico" : "conferma",
  };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dati.destinatario)) return { errore: "Indirizzo PEC del destinatario non valido" };
  if (!dati.oggetto || !dati.testo) return { errore: "Oggetto e testo sono obbligatori" };
  if (!(intervallo >= 1 && intervallo <= 365)) return { errore: "Intervallo tra 1 e 365 giorni" };
  const clientId = t(f, "client_id");
  const { error } = id
    ? await supabase.from("pec_solleciti").update(dati).eq("id", id)
    : await supabase.from("pec_solleciti").insert({ ...dati, client_id: clientId, case_id: t(f, "case_id") || null, office_id: DA_TRIGGER });
  if (error) return { errore: "Salvataggio non riuscito: " + error.message };
  aggiorna();
  revalidatePath(`/clienti/${clientId}`);
  return { ok: id ? "Sollecito aggiornato" : "Sollecito programmato" };
}

export async function inviaSollecitoOra(id: string): Promise<Esito> {
  const p = await richiediProfilo();
  const supabase = await createClient();
  const { data: s } = await supabase.from("pec_solleciti").select("id, client_id").eq("id", id).maybeSingle();
  if (!s) return { errore: "Sollecito non trovato" };
  const r = await inviaSollecito(createAdminClient(), id, { utente: p.id });
  aggiorna();
  revalidatePath(`/clienti/${s.client_id}`);
  return r.ok ? { ok: r.ok } : { errore: r.errore };
}

export async function rimandaSollecito(id: string, giorni: number): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase
    .from("pec_solleciti")
    .update({ prossimo_invio: aggiungiGiorni(oggiRoma(), giorni) })
    .eq("id", id)
    .select("client_id");
  if (!data?.length) return { errore: "Non trovato" };
  aggiorna();
  revalidatePath(`/clienti/${data[0].client_id}`);
  return { ok: `Rimandato di ${giorni} giorni` };
}

export async function attivaSollecito(id: string, attivo: boolean): Promise<Esito> {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase
    .from("pec_solleciti")
    .update(attivo ? { attivo: true, motivo_stop: null } : { attivo: false, motivo_stop: "Interrotto da un operatore" })
    .eq("id", id)
    .select("client_id");
  if (!data?.length) return { errore: "Non trovato" };
  aggiorna();
  revalidatePath(`/clienti/${data[0].client_id}`);
  return { ok: attivo ? "Sollecito riattivato" : "Sollecito interrotto" };
}
