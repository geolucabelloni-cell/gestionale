"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { richiediProfilo, type Profilo } from "@/lib/auth";
import { cifra } from "@/lib/cifratura";
import { oggiRoma, aggiungiGiorni } from "@/lib/tempo";
import { apriCasellaSede, assegna, clienteDelModello, controllaPec, riprovaSmistamento } from "@/lib/pec/elabora";
import { inviaAutomatici, inviaPecPratica, inviaSollecito } from "@/lib/pec/solleciti";
import { adattaPec, type DatiCliente } from "@/lib/pec/modello";
import { leggiPecDaTesto } from "@/lib/pec/da-testo";
import { leggiMessaggio } from "@/lib/pec/busta";
import { adattaPecConAi, aiDisponibile, leggiPecDaFile } from "@/lib/ai/claude";
import { caricaContestoCliente } from "@/lib/contesto";
import { isDocumentoPec } from "@/lib/cartelle-pec";
import { datiDaRicevuta, raggruppaPec, sembraRicevuta, stessoNome, tipoRicevuta } from "@/lib/pec/pdf-salvati";
import { BUCKET } from "@/lib/documenti";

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
  // una casella in una sola sede: altrimenti ogni PEC verrebbe letta (e registrata) due volte
  const { data: doppia } = await admin.from("offices").select("nome").eq("pec_indirizzo", indirizzo).neq("id", officeId).limit(1).maybeSingle();
  if (doppia) return { errore: `Questa casella è già collegata alla sede «${doppia.nome}»: scollegala lì prima (o usa «Sposta»)` };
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
/** Sedi con la casella PEC su cui agisce l'utente: la sua; per la sede centrale tutte quelle collegate. */
async function sediConPec(p: Profilo) {
  const admin = createAdminClient();
  let q = admin.from("offices").select("id, pec_indirizzo").not("pec_indirizzo", "is", null);
  if (p.ruolo !== "admin_rete") q = q.eq("id", p.office_id ?? DA_TRIGGER);
  return (await q).data ?? [];
}

export async function controllaOra(): Promise<Esito> {
  const p = await richiediProfilo();
  const sedi = await sediConPec(p);
  if (!sedi.length) return { errore: "Casella PEC non configurata (Impostazioni → PEC)" };
  const admin = createAdminClient();
  const tot = { letti: 0, smistati: 0, daSmistare: 0, solleciti: 0 };
  for (const sede of sedi) {
    const r = await controllaPec(admin, sede.id, { forza: true, inviaAutomatici: inviaAutomatici(admin, sede.id, sede.pec_indirizzo) });
    if (r.errore) return { errore: `Controllo non riuscito (${sede.pec_indirizzo}): ${r.errore}` };
    tot.letti += r.letti;
    tot.smistati += r.smistati;
    tot.daSmistare += r.daSmistare;
    tot.solleciti += r.solleciti;
  }
  aggiorna();
  return {
    ok: `Letti ${tot.letti} messaggi: ${tot.smistati} assegnati alle pratiche, ${tot.daSmistare} da smistare${tot.solleciti ? `, ${tot.solleciti} solleciti inviati` : ""}`,
  };
}

export async function riprovaAbbinamento(): Promise<Esito> {
  const p = await richiediProfilo();
  const sedi = await sediConPec(p);
  const tot = { provate: 0, assegnate: 0, rimaste: 0 };
  for (const sede of sedi) {
    const r = await riprovaSmistamento(createAdminClient(), sede.id);
    tot.provate += r.provate;
    tot.assegnate += r.assegnate;
    tot.rimaste += r.rimaste;
  }
  aggiorna();
  return {
    ok: `Riprovate ${tot.provate} PEC: ${tot.assegnate} assegnate in automatico${tot.rimaste ? `, ${tot.rimaste} ancora da smistare${tot.provate < tot.rimaste + tot.assegnate ? " (premi di nuovo per continuare)" : ""}` : ""}`,
  };
}

/**
 * Sposta la casella PEC (indirizzo, password, avanzamento della lettura) in un'altra sede, con le PEC non ancora
 * assegnate, e riprova subito ad abbinarle ai clienti di quella sede. Solo sede centrale.
 */
export async function spostaCasellaPec(daSede: string, aSede: string): Promise<Esito> {
  const p = await richiediProfilo();
  if (p.ruolo !== "admin_rete") return { errore: "Solo la sede centrale può spostare la casella" };
  if (!aSede || daSede === aSede) return { errore: "Scegli un'altra sede" };
  const admin = createAdminClient();
  const [{ data: da }, { data: a }] = await Promise.all([
    admin.from("offices").select("id, pec_indirizzo, pec_imap_host, pec_smtp_host, pec_leggi_dal, pec_ultimo_controllo").eq("id", daSede).single(),
    admin.from("offices").select("id, nome, pec_indirizzo").eq("id", aSede).single(),
  ]);
  if (!da?.pec_indirizzo) return { errore: "Questa sede non ha una casella PEC collegata" };
  if (!a) return { errore: "Sede non trovata" };
  if (a.pec_indirizzo) return { errore: `La sede ${a.nome} ha già la casella ${a.pec_indirizzo}` };
  const { data: segreti } = await admin
    .from("office_secrets")
    .select("pec_password_cifrata, pec_uid_arrivo, pec_uid_inviate, pec_uidvalidity")
    .eq("office_id", daSede)
    .maybeSingle();

  await admin
    .from("offices")
    .update({
      pec_indirizzo: da.pec_indirizzo,
      pec_imap_host: da.pec_imap_host,
      pec_smtp_host: da.pec_smtp_host,
      pec_leggi_dal: da.pec_leggi_dal,
      pec_ultimo_controllo: da.pec_ultimo_controllo,
      pec_errore: null,
    })
    .eq("id", aSede);
  const { error: e1 } = await admin.from("office_secrets").upsert({ office_id: aSede, ...(segreti ?? {}) }, { onConflict: "office_id" });
  if (e1) return { errore: e1.message };
  await admin.from("offices").update({ pec_indirizzo: null, pec_ultimo_controllo: null, pec_errore: null }).eq("id", daSede);
  await admin
    .from("office_secrets")
    .update({ pec_password_cifrata: null, pec_uid_arrivo: 0, pec_uid_inviate: 0, pec_uidvalidity: null })
    .eq("office_id", daSede);
  // le PEC non ancora collegate a un cliente seguono la casella (ricevute comprese)
  const { count } = await admin.from("pec_messaggi").update({ office_id: aSede }, { count: "exact" }).eq("office_id", daSede).is("client_id", null);
  await admin.from("audit_log").insert({
    azione: "sposta_casella_pec",
    entita: "offices",
    entita_id: aSede,
    office_id: aSede,
    user_id: p.id,
    dettagli: { da: daSede, indirizzo: da.pec_indirizzo, pec: count },
  });
  const r = await riprovaSmistamento(admin, aSede);
  revalidatePath("/impostazioni");
  aggiorna();
  return { ok: `Casella spostata in ${a.nome} con ${count ?? 0} PEC: ${r.assegnate} assegnate subito ai clienti, ${r.rimaste} ancora da smistare` };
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
  try {
    // cliente di un'altra sede (l'utente le vede entrambe, verificato sopra): la PEC passa nella sede del cliente
    if (rec.office_id !== cli.office_id) {
      const admin = createAdminClient();
      await admin.from("pec_messaggi").update({ office_id: cli.office_id }).eq("id", pecId);
      await admin
        .from("audit_log")
        .insert({
          azione: "pec_trasferita_sede",
          entita: "pec_messaggi",
          entita_id: pecId,
          office_id: cli.office_id,
          user_id: p.id,
          dettagli: { da: rec.office_id },
        });
    }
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

// ---------------------------------------------------------------------
// Scrivere una PEC dalla pratica, anche partendo da una già inviata
// ---------------------------------------------------------------------
/** PEC inviate dalla sede (per usarle come base), cercando per oggetto, destinatario o testo. */
export async function cercaPecInviate(q: string) {
  await richiediProfilo();
  const supabase = await createClient();
  let query = supabase
    .from("pec_messaggi")
    .select("id, oggetto, destinatari, data, clients(cognome, nome)")
    .eq("direzione", "out")
    .eq("tipo", "inviata")
    .order("data", { ascending: false })
    .limit(25);
  const parola = q
    .trim()
    .replace(/[%_,()"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (parola) query = query.or(`oggetto.ilike."%${parola}%",testo.ilike."%${parola}%",destinatari.cs.{"${parola.toLowerCase()}"}`);
  const { data } = await query;
  return (data ?? []).map((m) => ({
    id: m.id,
    oggetto: m.oggetto ?? "(senza oggetto)",
    destinatario: m.destinatari[0] ?? "",
    data: m.data,
    cliente: m.clients ? `${m.clients.cognome} ${m.clients.nome}` : null,
  }));
}

/** Destinatario, oggetto e testo di una PEC inviata, adattati al cliente della pratica (nome, CF, tag). */
export async function preparaDaPec(pecId: string, clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const [{ data: m }, { data: nuovo }] = await Promise.all([
    supabase.from("pec_messaggi").select("oggetto, testo, destinatari, clients(nome, cognome, codice_fiscale, tags)").eq("id", pecId).maybeSingle(),
    supabase.from("clients").select("nome, cognome, codice_fiscale, tags").eq("id", clientId).maybeSingle(),
  ]);
  if (!m || !nuovo) return { errore: "PEC o cliente non trovati" };
  const oggetto = adattaPec(m.oggetto ?? "", m.clients, nuovo);
  const testo = adattaPec(m.testo ?? "", m.clients, nuovo);
  return {
    destinatario: m.destinatari[0] ?? "",
    oggetto: oggetto.testo,
    testo: testo.testo,
    sostituzioni: oggetto.sostituzioni + testo.sostituzioni,
    daControllare: [...new Set([...oggetto.daControllare, ...testo.daControllare])],
    stessoCliente: !!m.clients && m.clients.nome === nuovo.nome && m.clients.cognome === nuovo.cognome,
  };
}

export async function inviaNuovaPec(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  const supabase = await createClient();
  const clientId = t(f, "client_id");
  const destinatario = t(f, "destinatario").toLowerCase();
  const oggetto = t(f, "oggetto");
  const testo = String(f.get("testo") ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destinatario)) return { errore: "Indirizzo PEC del destinatario non valido" };
  if (!oggetto || !testo) return { errore: "Oggetto e testo sono obbligatori" };
  if (/\[(CODICE FISCALE|TAG|DA COMPLETARE)\b/i.test(oggetto + testo)) return { errore: "Completa i dati tra parentesi quadre prima di inviare" };
  // il cliente deve essere visibile all'utente (regole della sede)
  const { data: cliente } = await supabase.from("clients").select("id, office_id").eq("id", clientId).maybeSingle();
  if (!cliente) return { errore: "Cliente non trovato" };
  const caseId = t(f, "case_id") || null;
  const r = await inviaPecPratica(createAdminClient(), {
    officeId: cliente.office_id,
    clientId,
    caseId,
    destinatario,
    oggetto,
    testo,
    allegati: f.getAll("allegati").map(String).filter(Boolean),
    utente: p.id,
  });
  aggiorna();
  revalidatePath(`/clienti/${clientId}`);
  return r.ok ? { ok: r.ok } : { errore: r.errore };
}

type Modello = { errore?: string; destinatario?: string; oggetto?: string; testo?: string; avviso?: string };

/** Testo di un PDF: prima il testo vero (PDF «digitali»), se manca (scansione) l'AI. */
async function pecDaPdf(dati: Uint8Array): Promise<{ destinatario: string | null; oggetto: string; testo: string; grezzo?: string } | { errore: string }> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  try {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(dati)), { mergePages: true });
    const letto = leggiPecDaTesto(String(text));
    if (letto.testo.length >= 40 || letto.oggetto) return { ...letto, grezzo: String(text) };
  } catch {
    /* PDF danneggiato o protetto: si prova con l'AI */
  }
  if (!aiDisponibile()) return { errore: "Il PDF non contiene testo (è una scansione) e l'AI non è attiva" };
  try {
    return await leggiPecDaFile(Buffer.from(dati).toString("base64"), "application/pdf");
  } catch {
    return { errore: "Non sono riuscito a leggere il PDF" };
  }
}

/**
 * Adatta oggetto e testo al cliente della pratica. Se non si sa di chi era il modello (PDF caricato) o il nome del
 * cliente non compare nel testo, si cerca in archivio il cliente citato nel modello per sostituirne i dati.
 */
async function adatta(
  m: { destinatario: string | null; oggetto: string; testo: string },
  da: DatiCliente | null,
  a: DatiCliente & { id: string; office_id: string },
  extra = "",
): Promise<Modello> {
  let stesso = !!da && da.nome === a.nome && da.cognome === a.cognome;
  const citato = new RegExp(`(?<![\\p{L}])${a.cognome.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(`${m.oggetto}\n${m.testo}`);
  let riconosciuto = "";
  if ((!da || stesso) && !citato && (m.oggetto || m.testo)) {
    const vecchio = await clienteDelModello(createAdminClient(), a.office_id, m.oggetto, m.testo, a.id).catch(() => null);
    if (vecchio) {
      da = vecchio;
      stesso = false;
      riconosciuto = ` Il modello era di ${vecchio.cognome} ${vecchio.nome}.`;
    }
  }
  const o = adattaPec(m.oggetto, stesso ? null : da, a);
  const t = adattaPec(m.testo, stesso ? null : da, a);
  const controlla = [...new Set([...o.daControllare, ...t.daControllare])];
  const avviso =
    (stesso
      ? "Copiata dalla PEC dello stesso cliente."
      : da
        ? `Copiata e adattata a questo cliente (${o.sostituzioni + t.sostituzioni} sostituzioni).${riconosciuto}`
        : "Copiata dal file: non ho riconosciuto di quale cliente fosse, controlla nomi e dati.") +
    extra +
    (controlla.length ? ` Controlla: ${controlla.join(", ")}.` : "") +
    (aiDisponibile() ? " Puoi usare «Adatta con l'AI» per sistemare anche familiari, date e luoghi." : "");
  return { destinatario: m.destinatario ?? "", oggetto: o.testo, testo: t.testo, avviso };
}

/** L'AI riscrive il modello con i dati di questo cliente (anagrafica, diario, documenti): quello che non sa lo segna da completare. */
export async function adattaConAi(clientId: string, caseId: string | null, oggetto: string, testo: string): Promise<Modello> {
  await richiediProfilo();
  if (!aiDisponibile()) return { errore: "L'AI non è attiva" };
  if (!testo.trim()) return { errore: "Prima carica o scrivi il testo da adattare" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("id").eq("id", clientId).maybeSingle();
  if (!c) return { errore: "Cliente non trovato" };
  const contesto = await caricaContestoCliente(supabase, clientId, 40);
  let pratica = "";
  if (caseId) {
    const { data: p } = await supabase.from("cases").select("tipo, descrizione, riferimento_esterno").eq("id", caseId).maybeSingle();
    if (p) pratica = `${p.tipo}${p.descrizione ? ` – ${p.descrizione}` : ""}${p.riferimento_esterno ? ` (rif. ${p.riferimento_esterno})` : ""}`;
  }
  try {
    const r = await adattaPecConAi({ oggetto: oggetto.slice(0, 500), testo: testo.slice(0, 20000), contesto, pratica });
    const avviso =
      (r.modifiche.length ? `Adattata con l'AI: ${r.modifiche.slice(0, 8).join("; ")}.` : "L'AI non ha trovato nulla da cambiare.") +
      (r.da_completare.length ? ` Da completare a mano (segnato [DA COMPLETARE …]): ${r.da_completare.join("; ")}.` : "") +
      " Rileggi prima di inviare.";
    return { oggetto: r.oggetto, testo: r.testo, avviso };
  } catch {
    return { errore: "L'AI non è riuscita ad adattare il testo: riprova" };
  }
}

/** Documenti del cliente che sono PEC (cartelle PEC, file .eml, ricevute, stampe): da usare come base. */
export async function documentiPecCliente(clientId: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const [{ data }, { data: cartelle }] = await Promise.all([
    supabase
      .from("documents")
      .select("id, nome, mime_type, created_at, folder_id")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("folders").select("id, nome, parent_id").eq("client_id", clientId),
  ]);
  // percorso completo della cartella (es. «PEC / 10DIC26»): conta anche se il file sta in una sottocartella di «PEC»
  const perId = new Map((cartelle ?? []).map((c) => [c.id, c]));
  const percorso = (id: string | null) => {
    const parti: string[] = [];
    for (let c = id ? perId.get(id) : undefined, n = 0; c && n < 10; c = c.parent_id ? perId.get(c.parent_id) : undefined, n++) parti.unshift(c.nome);
    return parti.join(" / ");
  };
  const files = (data ?? [])
    .filter((d) => /\.(eml|pdf)$/i.test(d.nome) || d.mime_type === "message/rfc822" || d.mime_type === "application/pdf")
    .map((d) => ({ id: d.id, nome: d.nome, data: d.created_at, folder_id: d.folder_id, cartella: percorso(d.folder_id) }));
  // le PEC salvate in PDF: l'invio ha lo stesso nome delle ricevute («ACCETTAZIONE_…», «CONSEGNA_…»)
  const { invii, altri, ricevuteSole } = raggruppaPec(files);
  const sembraPec = (f: (typeof files)[number]) => /\.eml$/i.test(f.nome) || isDocumentoPec(f.nome) || /(^|\/\s*)pec\b/i.test(f.cartella);
  const piuRecenti = <T extends { data: string }>(xs: T[]) => xs.sort((x, y) => y.data.localeCompare(x.data));
  return [
    ...piuRecenti(invii).map((f) => ({ ...f, tipo: "inviata" as const })),
    ...piuRecenti(altri.filter(sembraPec)).map((f) => ({ ...f, ricevute: [] as string[], tipo: "pec" as const })),
    ...piuRecenti(altri.filter((f) => !sembraPec(f))).map((f) => ({ ...f, ricevute: [] as string[], tipo: "pdf" as const })),
    ...piuRecenti(ricevuteSole).map((f) => ({ ...f, ricevute: [] as string[], tipo: "ricevuta" as const })),
  ]
    .slice(0, 300)
    .map(({ id, nome, data, cartella, ricevute, tipo }) => ({ id, nome, data, cartella, ricevute, tipo }));
}

/** Modello da un documento salvato (PEC .eml o PDF) di questo o di un altro cliente. */
export async function modelloDaDocumento(documentId: string, clientId: string, opz: { daRicevuta?: boolean } = {}): Promise<Modello> {
  await richiediProfilo();
  const supabase = await createClient();
  const [{ data: doc }, { data: nuovo }] = await Promise.all([
    supabase
      .from("documents")
      .select("nome, mime_type, storage_path, office_id, client_id, folder_id, clients(nome, cognome, codice_fiscale, tags)")
      .eq("id", documentId)
      .maybeSingle(),
    supabase.from("clients").select("id, office_id, nome, cognome, codice_fiscale, tags").eq("id", clientId).maybeSingle(),
  ]);
  if (!doc || !nuovo) return { errore: "Documento o cliente non trovati" };
  const { data: file } = await supabase.storage.from(BUCKET).download(doc.storage_path);
  if (!file) return { errore: "File non disponibile nell'archivio" };
  const dati = new Uint8Array(await file.arrayBuffer());
  if (/\.eml$/i.test(doc.nome) || doc.mime_type === "message/rfc822") {
    const m = await leggiMessaggio(Buffer.from(dati));
    // PEC inviata dallo studio: si riscrive allo stesso destinatario; PEC ricevuta: si risponde a chi l'ha mandata
    const { data: sede } = await createAdminClient().from("offices").select("pec_indirizzo").eq("id", doc.office_id).single();
    const nostra = !!sede?.pec_indirizzo && m.mittente?.toLowerCase() === sede.pec_indirizzo.toLowerCase();
    return await adatta(
      { destinatario: nostra ? (m.destinatari[0] ?? null) : m.mittente, oggetto: m.oggetto, testo: m.testo },
      doc.clients,
      nuovo,
      nostra ? "" : " È una PEC ricevuta: il destinatario è chi l'ha mandata.",
    );
  }
  if (/\.pdf$/i.test(doc.nome) || doc.mime_type === "application/pdf") {
    const m = await pecDaPdf(dati);
    if ("errore" in m) return { errore: m.errore };
    // è una ricevuta (dal nome o dal contenuto)? si usa l'invio con lo stesso nome
    if (tipoRicevuta(doc.nome) || (m.grezzo && sembraRicevuta(m.grezzo))) {
      const { data: fratelli } = await supabase
        .from("documents")
        .select("id, nome, created_at, folder_id")
        .eq("client_id", doc.client_id)
        .neq("id", documentId)
        .ilike("nome", "%.pdf");
      const invio = (fratelli ?? [])
        .filter((f) => !tipoRicevuta(f.nome) && stessoNome(f.nome, doc.nome))
        .sort((x, y) => Number(y.folder_id === doc.folder_id) - Number(x.folder_id === doc.folder_id))[0];
      if (invio && !opz.daRicevuta) {
        const r = await modelloDaDocumento(invio.id, clientId, { daRicevuta: true });
        return r.errore ? r : { ...r, avviso: `Era una ricevuta: ho usato la PEC inviata «${invio.nome}». ${r.avviso ?? ""}`.trim() };
      }
      const dr = datiDaRicevuta(m.grezzo ?? "");
      return adatta(
        { destinatario: dr.destinatario ?? m.destinatario, oggetto: dr.oggetto || m.oggetto, testo: "" },
        doc.clients,
        nuovo,
        " È una ricevuta e non ho trovato la PEC inviata con lo stesso nome: ho preso oggetto e destinatario, il testo va scritto.",
      );
    }
    return adatta(m, doc.clients, nuovo);
  }
  return { errore: "Formato non supportato: usa una PEC (.eml) o un PDF" };
}

/** Modello da un PDF caricato dal computer (stampa di una PEC o un testo già pronto). */
export async function modelloDaPdfCaricato(f: FormData): Promise<Modello> {
  await richiediProfilo();
  const file = f.get("pdf");
  const clientId = String(f.get("client_id") ?? "");
  if (!(file instanceof File) || !file.size) return { errore: "Scegli un PDF" };
  if (file.size > 10 * 1024 * 1024) return { errore: "PDF troppo grande (massimo 10 MB)" };
  if (!/pdf/i.test(file.type) && !/\.pdf$/i.test(file.name)) return { errore: "Il file deve essere un PDF" };
  const supabase = await createClient();
  const { data: nuovo } = await supabase.from("clients").select("id, office_id, nome, cognome, codice_fiscale, tags").eq("id", clientId).maybeSingle();
  if (!nuovo) return { errore: "Cliente non trovato" };
  const m = await pecDaPdf(new Uint8Array(await file.arrayBuffer()));
  if ("errore" in m) return { errore: m.errore };
  return adatta(m, null, nuovo);
}
