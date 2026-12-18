"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo, richiediRuolo, type Profilo } from "@/lib/auth";
import { eseguiBackup } from "@/lib/backup-notturno";
import { controllaPassword } from "@/lib/password";

type Esito = { errore?: string; ok?: string } | null;
const t = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function puoGestireSede(p: Profilo, officeId: string) {
  return p.ruolo === "admin_rete" || (p.ruolo === "titolare" && p.office_id === officeId);
}

export async function salvaSede(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  const id = t(f, "id");
  if (!puoGestireSede(p, id)) return { errore: "Non autorizzato" };
  const supabase = await createClient();
  const phoneId = t(f, "wa_phone_number_id") || null;
  const { error } = await supabase
    .from("offices")
    .update({
      nome: t(f, "nome"),
      citta: t(f, "citta") || null,
      indirizzo: t(f, "indirizzo") || null,
      telefono: t(f, "telefono") || null,
      email: t(f, "email") || null,
      wa_phone_number_id: phoneId,
      wa_provider: t(f, "wa_provider") === "callbell" ? "callbell" : "meta",
      callbell_channel_uuid: t(f, "callbell_channel_uuid") || null,
      wa_numero_visualizzato: t(f, "wa_numero_visualizzato") || null,
      ai_risposta_automatica: f.get("ai_risposta_automatica") === "on",
      ai_istruzioni: t(f, "ai_istruzioni"),
    })
    .eq("id", id);
  if (error) return { errore: error.code === "23505" ? "Questo Phone Number ID è già usato da un'altra sede" : error.message };

  const admin = createAdminClient();
  const { data: segreti } = await admin.from("office_secrets").select("*").eq("office_id", id).maybeSingle();
  const nuovi = {
    office_id: id,
    wa_access_token: segreti?.wa_access_token ?? null,
    callbell_api_token: segreti?.callbell_api_token ?? null,
    callbell_webhook_token: segreti?.callbell_webhook_token ?? null,
  };
  const token = t(f, "wa_access_token");
  if (token) nuovi.wa_access_token = token;
  if (f.get("rimuovi_token") === "on") nuovi.wa_access_token = null;
  const tokenCallbell = t(f, "callbell_api_token");
  if (tokenCallbell) nuovi.callbell_api_token = tokenCallbell;
  if (t(f, "wa_provider") === "callbell" && !nuovi.callbell_webhook_token) nuovi.callbell_webhook_token = crypto.randomUUID().replaceAll("-", "");
  await admin.from("office_secrets").upsert(nuovi);
  revalidatePath("/impostazioni");
  return { ok: "Impostazioni salvate" };
}

export async function creaUtente(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  const officeId = t(f, "office_id");
  const ruolo = t(f, "ruolo") as Profilo["ruolo"];
  if (!puoGestireSede(p, officeId)) return { errore: "Non autorizzato" };
  if (!["operatore", "titolare", "admin_rete"].includes(ruolo)) return { errore: "Ruolo non valido" };
  if (p.ruolo !== "admin_rete" && ruolo !== "operatore") return { errore: "Il titolare può creare solo operatori" };
  const email = t(f, "email").toLowerCase();
  const password = t(f, "password");
  const errPw = controllaPassword(password);
  if (errPw) return { errore: errPw };

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) return { errore: error?.message.includes("already") ? "Esiste già un utente con questa email" : (error?.message ?? "Errore") };
  const { error: e2 } = await admin.from("profiles").insert({ id: data.user.id, email, nome_completo: t(f, "nome_completo"), ruolo, office_id: officeId });
  if (e2) {
    await admin.auth.admin.deleteUser(data.user.id);
    return { errore: e2.message };
  }
  revalidatePath("/impostazioni");
  revalidatePath("/rete");
  return { ok: `Utente ${email} creato. Comunica la password all'utente.` };
}

export async function impostaAttivo(userId: string, attivo: boolean) {
  const p = await richiediProfilo();
  if (userId === p.id) return { errore: "Non puoi disattivare te stesso" };
  const admin = createAdminClient();
  const { data: u } = await admin.from("profiles").select("office_id, ruolo").eq("id", userId).single();
  if (!u || !puoGestireSede(p, u.office_id ?? "") || (p.ruolo !== "admin_rete" && u.ruolo !== "operatore")) return { errore: "Non autorizzato" };
  await admin.from("profiles").update({ attivo }).eq("id", userId);
  await admin.auth.admin.updateUserById(userId, { ban_duration: attivo ? "none" : "876000h" });
  revalidatePath("/impostazioni");
  return { ok: attivo ? "Utente riattivato" : "Utente disattivato" };
}

export async function reimpostaPassword(userId: string, password: string) {
  const p = await richiediProfilo();
  const errPw = controllaPassword(password);
  if (errPw) return { errore: errPw };
  const admin = createAdminClient();
  const { data: u } = await admin.from("profiles").select("office_id, ruolo").eq("id", userId).single();
  if (!u || (userId !== p.id && (!puoGestireSede(p, u.office_id ?? "") || (p.ruolo !== "admin_rete" && u.ruolo !== "operatore"))))
    return { errore: "Non autorizzato" };
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  return error ? { errore: error.message } : { ok: "Password aggiornata" };
}

/** Telefono perso o cambiato: toglie le app di autenticazione dell'utente, che al prossimo accesso ne attiverà una nuova. */
export async function azzeraDoppioControllo(userId: string) {
  const p = await richiediProfilo();
  const admin = createAdminClient();
  const { data: u } = await admin.from("profiles").select("office_id, ruolo").eq("id", userId).single();
  if (!u || userId === p.id || !puoGestireSede(p, u.office_id ?? "") || (p.ruolo !== "admin_rete" && u.ruolo !== "operatore"))
    return { errore: "Non autorizzato" };
  const { data, error } = await admin.auth.admin.mfa.listFactors({ userId });
  if (error) return { errore: error.message };
  for (const f of data.factors) await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
  await admin.from("audit_log").insert({ azione: "azzera_doppio_controllo", entita: "profiles", entita_id: userId, office_id: u.office_id, user_id: p.id });
  revalidatePath("/impostazioni");
  return { ok: "Doppio controllo azzerato: al prossimo accesso l'utente collegherà il nuovo telefono" };
}

/** Sede centrale: rende obbligatorio (o facoltativo) il doppio controllo per tutti gli utenti. */
export async function impostaMfaObbligatoria(attiva: boolean) {
  const p = await richiediProfilo();
  if (p.ruolo !== "admin_rete") return { errore: "Non autorizzato" };
  const supabase = await createClient();
  const [{ data: sessione }, { data: fattori }] = await Promise.all([supabase.auth.getClaims(), supabase.auth.mfa.listFactors()]);
  if (attiva && (sessione?.claims?.aal !== "aal2" || !(fattori?.totp ?? []).some((f) => f.status === "verified")))
    return { errore: "Prima attiva il doppio controllo sul tuo utente (Il mio profilo → Doppio controllo)" };
  const { error } = await supabase
    .from("impostazioni_rete")
    .upsert({ chiave: "mfa_obbligatoria", valore: attiva, aggiornato_at: new Date().toISOString(), aggiornato_da: p.id });
  if (error) return { errore: error.message };
  await supabase
    .from("audit_log")
    .insert({ azione: attiva ? "mfa_obbligatoria_accesa" : "mfa_obbligatoria_spenta", entita: "impostazioni_rete", office_id: p.office_id, user_id: p.id });
  return { ok: attiva ? "Doppio controllo obbligatorio: chi non l'ha attivato lo attiverà al prossimo clic" : "Doppio controllo facoltativo" };
}

/** Sede centrale: apre una nuova sede in franchising con il suo titolare. */
export async function creaSede(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  if (p.ruolo !== "admin_rete") return { errore: "Non autorizzato" };
  const supabase = await createClient();

  // copia le istruzioni AI della sede centrale come base di partenza
  const { data: modello } = p.office_id ? await supabase.from("offices").select("ai_istruzioni").eq("id", p.office_id).single() : { data: null };
  const { data: sede, error } = await supabase
    .from("offices")
    .insert({ nome: t(f, "nome"), citta: t(f, "citta") || null, ai_istruzioni: modello?.ai_istruzioni ?? "" })
    .select("id")
    .single();
  if (error || !sede) return { errore: error?.message ?? "Errore" };

  if (t(f, "email")) {
    const fd = new FormData();
    fd.set("office_id", sede.id);
    fd.set("ruolo", "titolare");
    fd.set("email", t(f, "email"));
    fd.set("password", t(f, "password"));
    fd.set("nome_completo", t(f, "nome_completo"));
    const r = await creaUtente(null, fd);
    if (r?.errore) return { errore: `Sede creata, ma utente non creato: ${r.errore}` };
  }
  revalidatePath("/rete");
  return { ok: "Sede creata" };
}

/** Sede centrale: accende o spegne gli strumenti di importazione da TeamSystem. */
export async function impostaImportazione(attiva: boolean) {
  const p = await richiediProfilo();
  if (p.ruolo !== "admin_rete") return { errore: "Non autorizzato" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("impostazioni_rete")
    .upsert({ chiave: "importazione_attiva", valore: attiva, aggiornato_at: new Date().toISOString(), aggiornato_da: p.id });
  if (error) return { errore: error.message };
  await supabase
    .from("audit_log")
    .insert({ azione: attiva ? "importazione_accesa" : "importazione_spenta", entita: "impostazioni_rete", office_id: p.office_id, user_id: p.id });
  revalidatePath("/", "layout");
  return { ok: attiva ? "Importazione attivata: la trovi nel menu a sinistra" : "Importazione disattivata" };
}

/** Avvia subito la copia notturna (solo sede centrale). Utile la prima volta, per non aspettare più notti. */
export async function eseguiBackupOra(soloDocumenti = false) {
  await richiediRuolo("admin_rete");
  return eseguiBackup(createAdminClient(), 240, soloDocumenti);
}

/** Sede centrale: sedi in cui lavora un utente (titolare o operatore). La sede attiva resta tra quelle scelte. */
export async function impostaSediUtente(userId: string, sedi: string[]): Promise<Esito> {
  const p = await richiediRuolo("admin_rete");
  const scelte = [...new Set(sedi.filter(Boolean))];
  if (!scelte.length) return { errore: "Scegli almeno una sede" };
  const admin = createAdminClient();
  const [{ data: u }, { data: esistenti }] = await Promise.all([
    admin.from("profiles").select("office_id, ruolo").eq("id", userId).single(),
    admin.from("offices").select("id").in("id", scelte),
  ]);
  if (!u) return { errore: "Utente non trovato" };
  if (u.ruolo === "admin_rete") return { errore: "La sede centrale vede già tutte le sedi" };
  if ((esistenti ?? []).length !== scelte.length) return { errore: "Sede non valida" };
  // una sola sede: nessuna riga in più (l'utente lavora nella sua sede, come prima)
  await admin.from("profili_sedi").delete().eq("profile_id", userId);
  if (scelte.length > 1) {
    const { error } = await admin.from("profili_sedi").insert(scelte.map((office_id) => ({ profile_id: userId, office_id })));
    if (error) return { errore: "Salvataggio non riuscito (è stato eseguito l'aggiornamento 24 del database?)" };
  }
  if (!u.office_id || !scelte.includes(u.office_id)) await admin.from("profiles").update({ office_id: scelte[0] }).eq("id", userId);
  await admin
    .from("audit_log")
    .insert({ azione: "sedi_utente_modificate", entita: "profiles", entita_id: userId, office_id: scelte[0], user_id: p.id, dettagli: { sedi: scelte } });
  revalidatePath("/impostazioni");
  return { ok: scelte.length > 1 ? `Lavora in ${scelte.length} sedi` : "Lavora in una sola sede" };
}
