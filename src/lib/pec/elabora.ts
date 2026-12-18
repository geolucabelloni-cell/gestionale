import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import { BUCKET, percorsoStorage } from "@/lib/documenti";
import { decifra } from "@/lib/cifratura";
import { aiDisponibile, analizzaPec, type CandidatoPec } from "@/lib/ai/claude";
import { oggiRoma } from "@/lib/tempo";
import { STATI_PRATICA } from "@/lib/format";
import { CARTELLA_PEC, nomeCartellaData } from "@/lib/cartelle-pec";
import { nomePdfPec, pdfPec } from "./pdf-pec";
import { chiaveNome } from "@/lib/teamsystem";
import { apriCasella, type Casella, type Cartella } from "./casella";
import { indizi, leggiMessaggio, RICEVUTE, RICEVUTE_ERRORE, type MessaggioPec, type TipoPec } from "./busta";

type Db = SupabaseClient<Database>;
type Riga = Database["public"]["Tables"]["pec_messaggi"]["Row"];

export const BUCKET_PEC = "pec";
const MINUTI_TRA_CONTROLLI = 10;
const PER_GIRO = 40; // messaggi letti per cartella a ogni controllo

export type EsitoControllo = { saltato?: boolean; letti: number; smistati: number; daSmistare: number; solleciti: number; errore?: string };

// ---------------------------------------------------------------------
// Controllo della casella (al massimo ogni 10 minuti, oppure «Controlla ora»)
// ---------------------------------------------------------------------
export async function controllaPec(
  admin: Db,
  officeId: string,
  opz: { forza?: boolean; inviaAutomatici?: (casella: Casella) => Promise<number> } = {},
): Promise<EsitoControllo> {
  const esito: EsitoControllo = { letti: 0, smistati: 0, daSmistare: 0, solleciti: 0 };
  // «prenota» il controllo: se due persone aprono il gestionale insieme, legge uno solo
  const limite = new Date(Date.now() - MINUTI_TRA_CONTROLLI * 60_000).toISOString();
  let q = admin.from("offices").update({ pec_ultimo_controllo: new Date().toISOString() }).eq("id", officeId).not("pec_indirizzo", "is", null);
  if (!opz.forza) q = q.or(`pec_ultimo_controllo.is.null,pec_ultimo_controllo.lt.${limite}`);
  const { data: sede } = await q.select("id, pec_indirizzo, pec_imap_host, pec_smtp_host, pec_leggi_dal").maybeSingle();
  if (!sede?.pec_indirizzo) return { ...esito, saltato: true };

  const { data: segreti } = await admin
    .from("office_secrets")
    .select("pec_password_cifrata, pec_uid_arrivo, pec_uid_inviate")
    .eq("office_id", officeId)
    .maybeSingle();
  if (!segreti?.pec_password_cifrata) return { ...esito, saltato: true };

  let casella: Casella | null = null;
  try {
    casella = await apriCasella({
      indirizzo: sede.pec_indirizzo,
      password: decifra(segreti.pec_password_cifrata),
      imapHost: sede.pec_imap_host,
      smtpHost: sede.pec_smtp_host,
    });
    // prima le inviate, così le ricevute in arrivo trovano già il messaggio a cui si riferiscono
    for (const [cartella, colonna] of [
      ["inviate", "pec_uid_inviate"],
      ["arrivo", "pec_uid_arrivo"],
    ] as const) {
      const daUid = Number(segreti[colonna] ?? 0);
      const nuovi = await casella.nuovi(cartella as Cartella, daUid, PER_GIRO, sede.pec_leggi_dal);
      for (const m of nuovi) {
        const r = await registra(admin, officeId, m.raw, cartella === "inviate");
        esito.letti++;
        if (r === "smistata") esito.smistati++;
        if (r === "da_smistare") esito.daSmistare++;
        await admin
          .from("office_secrets")
          .update(colonna === "pec_uid_arrivo" ? { pec_uid_arrivo: m.uid } : { pec_uid_inviate: m.uid })
          .eq("office_id", officeId);
      }
    }
    if (opz.inviaAutomatici) esito.solleciti = await opz.inviaAutomatici(casella);
    await admin.from("offices").update({ pec_errore: null }).eq("id", officeId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[pec] controllo non riuscito", msg);
    await admin
      .from("offices")
      .update({ pec_errore: msg.slice(0, 300) })
      .eq("id", officeId);
    esito.errore = msg;
  } finally {
    await casella?.chiudi();
  }
  return esito;
}

// ---------------------------------------------------------------------
// Registrazione di un messaggio letto dalla casella
// ---------------------------------------------------------------------
export async function registra(admin: Db, officeId: string, raw: Buffer, inviata: boolean): Promise<"duplicato" | "ricevuta" | "smistata" | "da_smistare"> {
  const m = await leggiMessaggio(raw, inviata);
  const percorso = `${officeId}/${m.data.toISOString().slice(0, 7)}/${crypto.randomUUID()}.eml`;
  const { data: rec, error } = await admin
    .from("pec_messaggi")
    .insert({
      office_id: officeId,
      direzione: inviata ? "out" : "in", // le ricevute arrivano nella posta in arrivo
      tipo: m.tipo,
      message_id: m.messageId,
      riferimento: m.riferimento,
      mittente: m.mittente,
      destinatari: m.destinatari,
      oggetto: m.oggetto.slice(0, 500),
      testo: m.testo,
      data: m.data.toISOString(),
      allegati: m.allegati.map((a) => ({ nome: a.nome, mime: a.mime, dimensione: a.contenuto.length })) as unknown as NonNullable<Json>,
      storage_path: percorso,
      smistamento: RICEVUTE.includes(m.tipo) ? "automatica" : "da_smistare",
    })
    .select("*")
    .single();
  if (error) {
    if (error.code !== "23505") throw new Error(error.message);
    // già registrato: per le PEC inviate dal gestionale (solleciti) questa è la copia originale della posta inviata
    if (inviata) {
      const { data: gia } = await admin
        .from("pec_messaggi")
        .update({ storage_path: percorso })
        .eq("office_id", officeId)
        .eq("message_id", m.messageId)
        .eq("tipo", m.tipo)
        .is("storage_path", null)
        .select("*")
        .maybeSingle();
      if (gia) {
        await admin.storage.from(BUCKET_PEC).upload(percorso, raw, { contentType: "message/rfc822" });
        if (gia.client_id) await archiviaOriginale(admin, gia, gia.client_id, gia.case_id, "PEC inviata");
      }
    }
    return "duplicato";
  }
  await admin.storage.from(BUCKET_PEC).upload(percorso, raw, { contentType: "message/rfc822" });

  if (RICEVUTE.includes(m.tipo)) {
    await collegaRicevuta(admin, rec);
    return "ricevuta";
  }
  return smista(admin, rec, m);
}

/** La ricevuta prende cliente e pratica del messaggio inviato; la consegna va nella pratica come prova. */
async function collegaRicevuta(admin: Db, ric: Riga) {
  if (!ric.riferimento) return;
  const { data: inviato } = await admin
    .from("pec_messaggi")
    .select("id, client_id, case_id, oggetto, destinatari")
    .eq("office_id", ric.office_id)
    .eq("message_id", ric.riferimento)
    .in("tipo", ["inviata"])
    .maybeSingle();
  if (!inviato?.client_id) return; // si collegherà quando il messaggio inviato verrà assegnato
  await admin.from("pec_messaggi").update({ client_id: inviato.client_id, case_id: inviato.case_id }).eq("id", ric.id);
  await archiviaRicevuta(admin, { ...ric, client_id: inviato.client_id, case_id: inviato.case_id });
}

const NOMI_RICEVUTE: Record<string, string> = {
  accettazione: "Accettazione",
  "non-accettazione": "Mancata accettazione",
  "presa-in-carico": "Presa in carico",
  "avvenuta-consegna": "Consegna",
  "errore-consegna": "Mancata consegna",
  "preavviso-errore-consegna": "Preavviso mancata consegna",
  "rilevazione-virus": "Virus rilevato",
};

async function archiviaRicevuta(admin: Db, ric: Riga) {
  if (!ric.client_id) return;
  // nella cartella del giorno della PEC inviata, insieme al messaggio
  const { data: inviato } = ric.riferimento
    ? await admin
        .from("pec_messaggi")
        .select("data, oggetto")
        .eq("office_id", ric.office_id)
        .eq("message_id", ric.riferimento)
        .eq("tipo", "inviata")
        .maybeSingle()
    : { data: null };
  await archiviaOriginale(admin, ric, ric.client_id, ric.case_id, NOMI_RICEVUTE[ric.tipo] ?? "Ricevuta", inviato?.data ?? ric.data, inviato?.oggetto);
  if ((RICEVUTE_ERRORE as string[]).includes(ric.tipo)) {
    await admin.from("tasks").insert({
      office_id: ric.office_id,
      client_id: ric.client_id,
      case_id: ric.case_id,
      titolo: `PEC non consegnata: ${ric.oggetto ?? ""}`.slice(0, 200),
      descrizione: `Il gestore ha segnalato «${ric.tipo}». Verificare l'indirizzo del destinatario e reinviare.`,
      priorita: "alta",
      scadenza: oggiRoma(),
      origine: "pec",
    });
  }
}

// ---------------------------------------------------------------------
// Smistamento: indizi + AI → cliente e pratica
// ---------------------------------------------------------------------
/** Parole dell'oggetto che non sono nomi di persona (uffici, procedure, indirizzi…). */
const PAROLE_COMUNI =
  /^(re|fw|fwd|r|i|sollecito|esito|audizione|richiesta|istanza|convocazione|permesso|soggiorno|protezione|speciale|internazionale|ricongiungimento|familiare|cittadinanza|pratica|vestanet|prot|protocollo|oggetto|commissione|territoriale|questura|prefettura|ufficio|immigrazione|rinnovo|rilascio|appuntamento|integrazione|documentazione|documenti|documento|comunicazione|cui|codice|accesso|atti|amministrativi|amministrativo|sinistro|ricorso|tribunale|notifica|avviso|posta|certificata|via|viale|piazza|corso|val|del|della|dei|delle|per|con|sig|signor|signora)$/i;

async function candidati(admin: Db, officeId: string, m: Pick<MessaggioPec, "oggetto" | "testo">, altreSedi = false): Promise<CandidatoPec[]> {
  // altreSedi: si cerca tra i clienti delle ALTRE sedi (PEC arrivata alla sede sbagliata)
  const op = altreSedi ? "neq" : "eq";
  const testo = `${m.oggetto}\n${m.testo.slice(0, 3000)}`;
  const ind = indizi(testo);
  const trovati = new Map<string, { id: string; nome: string; cognome: string; codice_fiscale: string | null; data_nascita: string | null; tags: string[] }>();
  const aggiungi = (
    righe: { id: string; nome: string; cognome: string; codice_fiscale: string | null; data_nascita: string | null; tags: string[] }[] | null,
  ) => {
    for (const r of righe ?? []) if (trovati.size < 8) trovati.set(r.id, r);
  };
  const campi = "id, nome, cognome, codice_fiscale, data_nascita, tags";
  for (const t of ind.tag)
    aggiungi((await admin.from("clients").select(campi).filter("office_id", op, officeId).is("eliminato_at", null).contains("tags", [t]).limit(3)).data);
  for (const cf of ind.codiciFiscali)
    aggiungi((await admin.from("clients").select(campi).filter("office_id", op, officeId).is("eliminato_at", null).eq("codice_fiscale", cf).limit(3)).data);
  for (const cui of [...ind.cui, ...ind.vestanet])
    aggiungi(
      (
        await admin
          .rpc("cerca_clienti", { termini: [cui], nel_diario: true })
          .filter("office_id", op, officeId)
          .is("eliminato_at", null)
          .select(campi)
          .limit(3)
      ).data,
    );
  // nomi nell'oggetto (es. «SOLIMAN Mahmoud»): coppie di parole vicine che sono, PAROLE INTERE, nome e cognome
  // di un cliente (la ricerca trova anche pezzi di parola: «via» in «Silvia», da scartare)
  const parole = (m.oggetto.match(/[A-Za-zÀ-ÿ'’-]{3,}/g) ?? []).filter((p) => !PAROLE_COMUNI.test(p));
  const token = (c: { nome: string; cognome: string }) => chiaveNome(`${c.nome} ${c.cognome}`).split(" ");
  const interi = (ws: string[]) => (righe: Parameters<typeof aggiungi>[0]) => (righe ?? []).filter((c) => ws.every((w) => token(c).includes(chiaveNome(w))));
  let daNome = 0;
  for (let i = 0; i + 1 < parole.length && trovati.size < 8; i++) {
    const coppia = [parole[i], parole[i + 1]];
    const r = interi(coppia)(
      (
        await admin
          .rpc("cerca_clienti", { termini: coppia, nel_diario: false })
          .filter("office_id", op, officeId)
          .is("eliminato_at", null)
          .select(campi)
          .limit(10)
      ).data,
    );
    daNome += r.length;
    aggiungi(r.slice(0, 3));
  }
  // nessuna coppia: un cognome poco comune da solo (al massimo 3 clienti con quella parola intera)
  if (!daNome)
    for (const w of parole.filter((p) => p.length >= 5)) {
      if (trovati.size >= 8) break;
      const r = interi([w])(
        (
          await admin
            .rpc("cerca_clienti", { termini: [w], nel_diario: false })
            .filter("office_id", op, officeId)
            .is("eliminato_at", null)
            .select(campi)
            .limit(10)
        ).data,
      );
      if (r.length && r.length <= 3) aggiungi(r);
    }
  if (!trovati.size) return [];
  const ids = [...trovati.keys()];
  const { data: pratiche } = await admin
    .from("cases")
    .select("id, client_id, tipo, stato, riferimento_esterno, data_apertura")
    .in("client_id", ids)
    .is("eliminato_at", null)
    .order("data_apertura", { ascending: false });
  return ids.map((id) => {
    const c = trovati.get(id)!;
    return {
      client_id: id,
      descrizione: `${c.cognome} ${c.nome}${c.data_nascita ? `, nato/a il ${c.data_nascita}` : ""}${c.codice_fiscale ? `, CF ${c.codice_fiscale}` : ""}${c.tags.length ? `, tag ${c.tags.join(" ")}` : ""}`,
      pratiche: (pratiche ?? [])
        .filter((p) => p.client_id === id)
        .map((p) => ({
          id: p.id,
          descrizione: `${p.tipo} (${STATI_PRATICA[p.stato] ?? p.stato})${p.riferimento_esterno ? `, rif. ${p.riferimento_esterno}` : ""}, aperta il ${p.data_apertura}`,
        })),
    };
  });
}

/**
 * Cliente a cui era intestata una PEC usata come modello (PDF caricato dal computer o salvato nella pratica sbagliata):
 * il primo cliente riconosciuto dal nome nell'oggetto, dal codice fiscale o dal tag, diverso da quello per cui si scrive.
 */
export async function clienteDelModello(admin: Db, officeId: string, oggetto: string, testo: string, escludi: string) {
  const trovati = (await candidati(admin, officeId, { oggetto, testo })).filter((c) => c.client_id !== escludi);
  if (!trovati.length) return null;
  const { data } = await admin.from("clients").select("nome, cognome, codice_fiscale, tags").eq("id", trovati[0].client_id).maybeSingle();
  return data;
}

/** PEC non abbinata nella sua sede: il cliente è registrato in un'altra sede? (stessi indizi dello smistamento) */
export async function clienteAltraSedePec(admin: Db, officeId: string, oggetto: string, testo: string) {
  const [primo] = await candidati(admin, officeId, { oggetto, testo }, true);
  if (!primo) return null;
  const { data } = await admin.from("clients").select("id, nome, cognome, office_id, offices(nome)").eq("id", primo.client_id).maybeSingle();
  return data ? { id: data.id, nome: data.nome, cognome: data.cognome, office_id: data.office_id, sede: data.offices?.nome ?? "" } : null;
}

async function smista(admin: Db, rec: Riga, m: MessaggioPec): Promise<"smistata" | "da_smistare"> {
  const cand = await candidati(admin, rec.office_id, m);
  let scelta: { client_id: string | null; case_id: string | null; certo: boolean; riassunto: string; azione: string | null; scadenza: string | null } | null =
    null;
  let erroreAi = false;
  if (aiDisponibile() && cand.length) {
    try {
      scelta = await analizzaPec({
        direzione: rec.direzione as "in" | "out",
        mittente: rec.mittente,
        destinatari: rec.destinatari,
        oggetto: rec.oggetto ?? "",
        testo: rec.testo ?? "",
        allegati: m.allegati.map((a) => a.nome),
        candidati: cand,
        oggi: oggiRoma(),
      });
    } catch (e) {
      console.error("[pec] analisi AI non riuscita", e);
      erroreAi = true;
    }
  } else if (cand.length === 1 && (indizi(`${m.oggetto}\n${m.testo}`).tag.length || indizi(`${m.oggetto}\n${m.testo}`).codiciFiscali.length)) {
    // senza AI: un solo candidato trovato con tag o codice fiscale
    scelta = {
      client_id: cand[0].client_id,
      case_id: cand[0].pratiche.length === 1 ? cand[0].pratiche[0].id : null,
      certo: true,
      riassunto: "",
      azione: null,
      scadenza: null,
    };
  }
  const proposta = scelta?.client_id ? cand.find((c) => c.client_id === scelta!.client_id)?.descrizione.split(",")[0] : null;
  const motivo = !cand.length
    ? "Nessun cliente riconosciuto"
    : erroreAi
      ? "Analisi AI non riuscita: usa «Riprova l'abbinamento automatico»"
      : proposta
        ? `Abbinamento incerto (proposta: ${proposta})`
        : `Abbinamento incerto (possibili: ${cand
            .slice(0, 3)
            .map((c) => c.descrizione.split(",")[0])
            .join("; ")})`;
  await admin
    .from("pec_messaggi")
    .update({ ai_riassunto: scelta?.riassunto || null, ai_motivo: scelta?.client_id && scelta.certo ? null : motivo })
    .eq("id", rec.id);
  if (scelta?.client_id && scelta.certo) {
    await assegna(admin, rec.id, scelta.client_id, scelta.case_id, {
      automatica: true,
      azione: scelta.azione,
      scadenza: scelta.scadenza,
      allegati: m.allegati,
    });
    return "smistata";
  }
  return "da_smistare";
}

/**
 * Riprova lo smistamento automatico delle PEC rimaste «da smistare» (es. lette prima dell'importazione dei clienti).
 * Si ferma alla scadenza: le altre restano per il giro successivo.
 */
export async function riprovaSmistamento(admin: Db, officeId: string, secondi = 200) {
  const scadenza = Date.now() + secondi * 1000;
  const esito = { provate: 0, assegnate: 0, rimaste: 0 };
  const { data: lista } = await admin
    .from("pec_messaggi")
    .select("*")
    .eq("office_id", officeId)
    .eq("smistamento", "da_smistare")
    .not("storage_path", "is", null)
    .order("data", { ascending: false })
    .limit(500);
  for (const rec of lista ?? []) {
    if (Date.now() > scadenza) break;
    const { data: file } = await admin.storage.from(BUCKET_PEC).download(rec.storage_path!);
    if (!file) continue;
    esito.provate++;
    const m = await leggiMessaggio(Buffer.from(await file.arrayBuffer()), rec.direzione === "out");
    if ((await smista(admin, rec, m)) === "smistata") esito.assegnate++;
  }
  const { count } = await admin.from("pec_messaggi").select("id", { count: "exact", head: true }).eq("office_id", officeId).eq("smistamento", "da_smistare");
  esito.rimaste = count ?? 0;
  return esito;
}

// ---------------------------------------------------------------------
// Assegnazione a cliente e pratica (automatica o dall'elenco «da smistare»)
// ---------------------------------------------------------------------
export async function assegna(
  admin: Db,
  pecId: string,
  clientId: string,
  caseId: string | null,
  opz: {
    automatica?: boolean;
    azione?: string | null;
    scadenza?: string | null;
    allegati?: { nome: string; mime: string; contenuto: Buffer }[];
    utente?: string | null;
  } = {},
) {
  const { data: rec } = await admin.from("pec_messaggi").select("*").eq("id", pecId).single();
  if (!rec) throw new Error("PEC non trovata");
  const { data: cli } = await admin.from("clients").select("id, office_id, tags").eq("id", clientId).single();
  if (!cli || cli.office_id !== rec.office_id) throw new Error("Cliente di un'altra sede");
  await admin
    .from("pec_messaggi")
    .update({ client_id: clientId, case_id: caseId, smistamento: opz.automatica ? "automatica" : "smistata" })
    .eq("id", pecId);

  // messaggio originale e allegati → documenti della pratica, cartella «PEC / <giorno>»
  if (rec.tipo !== "altro") {
    const raw = await archiviaOriginale(admin, rec, clientId, caseId, rec.direzione === "in" ? "PEC ricevuta" : "PEC inviata");
    const allegati = opz.allegati ?? (raw ? (await leggiMessaggio(raw, rec.direzione === "out")).allegati : []);
    for (const a of allegati) await salvaDocumento(admin, rec.office_id, clientId, caseId, a.nome, a.contenuto, a.mime, rec.data);
  }

  // nota nel diario
  const chi = rec.direzione === "in" ? `ricevuta da ${rec.mittente ?? "?"}` : `inviata a ${rec.destinatari.join(", ")}`;
  await admin.from("client_notes").insert({
    office_id: rec.office_id,
    client_id: clientId,
    case_id: caseId,
    numero: 0,
    data_visita: rec.data.slice(0, 10),
    testo: `[PEC ${chi}] ${rec.oggetto ?? ""}${rec.ai_riassunto ? `\n${rec.ai_riassunto}` : ""}${(rec.allegati as { nome: string }[]).length ? `\nAllegati: ${(rec.allegati as { nome: string }[]).map((a) => a.nome).join(", ")}` : ""}`,
    origine: "sistema",
    author_id: opz.utente ?? null,
  });

  // cosa fare (solo PEC ricevute)
  if (rec.direzione === "in" && opz.azione) {
    await admin.from("tasks").insert({
      office_id: rec.office_id,
      client_id: clientId,
      case_id: caseId,
      titolo: opz.azione.slice(0, 200),
      descrizione: `Da PEC: ${rec.oggetto ?? ""}`,
      scadenza: opz.scadenza ?? null,
      priorita: "alta",
      origine: "pec",
    });
  }

  // tag dello studio scritti nella firma delle PEC inviate → etichette del cliente
  if (rec.direzione === "out") {
    const nuovi = indizi(rec.testo ?? "").tag.filter((t) => !cli.tags.map((x) => x.toLowerCase()).includes(t.toLowerCase()));
    if (nuovi.length)
      await admin
        .from("clients")
        .update({ tags: [...cli.tags, ...nuovi] })
        .eq("id", clientId);
  }

  // risposta dall'ufficio sollecitato → il sollecito si ferma e l'operatore verifica
  if (rec.direzione === "in" && rec.mittente && caseId) {
    const { data: fermati } = await admin
      .from("pec_solleciti")
      .update({ attivo: false, motivo_stop: `Risposta ricevuta il ${rec.data.slice(0, 10)}: ${rec.oggetto ?? ""}`.slice(0, 300) })
      .eq("case_id", caseId)
      .eq("attivo", true)
      .ilike("destinatario", rec.mittente)
      .select("id");
    if (fermati?.length)
      await admin.from("tasks").insert({
        office_id: rec.office_id,
        client_id: clientId,
        case_id: caseId,
        titolo: `Risposta alla PEC di sollecito: verificare`,
        descrizione: rec.oggetto ?? null,
        priorita: "alta",
        scadenza: oggiRoma(),
        origine: "pec",
      });
  }

  // ricevute già arrivate per questo invio
  if (rec.direzione === "out") {
    const { data: ricevute } = await admin
      .from("pec_messaggi")
      .select("*")
      .eq("office_id", rec.office_id)
      .eq("riferimento", rec.message_id)
      .is("client_id", null);
    for (const r of ricevute ?? []) {
      await admin.from("pec_messaggi").update({ client_id: clientId, case_id: caseId }).eq("id", r.id);
      await archiviaRicevuta(admin, { ...r, client_id: clientId, case_id: caseId });
    }
  }
}

/** Cartella «PEC / 10DIC26» del cliente (creata se manca). */
async function cartellaPec(admin: Db, officeId: string, clientId: string, data: string) {
  const trova = async (nome: string, parent: string | null) => {
    let q = admin.from("folders").select("id").eq("client_id", clientId).ilike("nome", nome);
    q = parent ? q.eq("parent_id", parent) : q.is("parent_id", null);
    return (await q.maybeSingle()).data?.id ?? null;
  };
  const crea = async (nome: string, parent: string | null) => {
    const r = await admin.from("folders").insert({ office_id: officeId, client_id: clientId, nome, parent_id: parent }).select("id").single();
    return r.data?.id ?? (await trova(nome, parent)); // creata nel frattempo da un altro controllo
  };
  const radice = (await trova(CARTELLA_PEC, null)) ?? (await crea(CARTELLA_PEC, null));
  if (!radice) return null;
  const nome = nomeCartellaData(data);
  return (await trova(nome, radice)) ?? (await crea(nome, radice));
}

/** Salva un file nei documenti del cliente, nella cartella «PEC / <data della PEC>», collegato alla pratica. */
export async function salvaDocumento(
  admin: Db,
  officeId: string,
  clientId: string,
  caseId: string | null,
  nome: string,
  contenuto: Buffer,
  mime: string,
  data: string,
) {
  const cartella = await cartellaPec(admin, officeId, clientId, data);
  const percorso = percorsoStorage(officeId, clientId, nome);
  const up = await admin.storage.from(BUCKET).upload(percorso, contenuto, { contentType: mime || "application/octet-stream" });
  if (up.error) throw new Error(up.error.message);
  await admin.from("documents").insert({
    office_id: officeId,
    client_id: clientId,
    case_id: caseId,
    folder_id: cartella,
    nome: nome.slice(0, 200),
    storage_path: percorso,
    mime_type: mime,
    dimensione: contenuto.length,
    origine: "pec",
  });
}

/** Titolo e prefisso del nome del PDF (schema dello studio: «ACCETTAZIONE_<oggetto>.pdf», «CONSEGNA_<oggetto>.pdf»). */
const STAMPA: Record<string, { titolo: string; prefisso: string }> = {
  "PEC inviata": { titolo: "Messaggio di posta certificata inviato", prefisso: "" },
  "PEC ricevuta": { titolo: "Messaggio di posta certificata ricevuto", prefisso: "" },
  Accettazione: { titolo: "Ricevuta di accettazione", prefisso: "ACCETTAZIONE" },
  "Mancata accettazione": { titolo: "Ricevuta di mancata accettazione", prefisso: "NON_ACCETTAZIONE" },
  "Presa in carico": { titolo: "Ricevuta di presa in carico", prefisso: "PRESA_IN_CARICO" },
  Consegna: { titolo: "Ricevuta di avvenuta consegna", prefisso: "CONSEGNA" },
  "Mancata consegna": { titolo: "Avviso di mancata consegna", prefisso: "MANCATA_CONSEGNA" },
  "Preavviso mancata consegna": { titolo: "Preavviso di mancata consegna", prefisso: "PREAVVISO_MANCATA_CONSEGNA" },
  "Virus rilevato": { titolo: "Avviso di rilevazione virus", prefisso: "VIRUS" },
};

/**
 * La PEC (o la ricevuta) tra i documenti del cliente come PDF, con lo stesso nome usato dallo studio;
 * il messaggio originale .eml (con la firma del gestore: vale come prova) resta nella sezione PEC.
 */
async function archiviaOriginale(
  admin: Db,
  rec: Riga,
  clientId: string,
  caseId: string | null,
  prefisso: string,
  data = rec.data,
  oggettoInvio?: string | null,
) {
  const stampa = STAMPA[prefisso] ?? { titolo: prefisso, prefisso: prefisso.toUpperCase().replace(/\s+/g, "_") };
  const pdf = await pdfPec({
    titolo: stampa.titolo,
    mittente: rec.mittente,
    destinatari: rec.destinatari,
    data: rec.data,
    oggetto: rec.oggetto,
    allegati: ((rec.allegati as { nome: string }[] | null) ?? []).map((a) => a.nome),
    testo: rec.testo ?? "",
  });
  // la ricevuta prende il nome della PEC inviata, così si ritrovano insieme
  await salvaDocumento(admin, rec.office_id, clientId, caseId, nomePdfPec(oggettoInvio ?? rec.oggetto, stampa.prefisso), pdf, "application/pdf", data);
  if (!rec.storage_path) return null;
  const { data: file } = await admin.storage.from(BUCKET_PEC).download(rec.storage_path);
  return file ? Buffer.from(await file.arrayBuffer()) : null;
}

/**
 * PEC appena inviata dal gestionale: il messaggio esatto va subito nei documenti della pratica («PEC / <giorno>»),
 * senza aspettare la copia della posta inviata (che a volte la casella non conserva).
 */
export async function archiviaInviata(admin: Db, rec: Riga, raw: Buffer) {
  if (!rec.client_id || rec.storage_path) return;
  const percorso = `${rec.office_id}/${rec.data.slice(0, 7)}/${crypto.randomUUID()}.eml`;
  const up = await admin.storage.from(BUCKET_PEC).upload(percorso, raw, { contentType: "message/rfc822" });
  if (up.error) throw new Error(up.error.message);
  await admin.from("pec_messaggi").update({ storage_path: percorso }).eq("id", rec.id);
  await archiviaOriginale(admin, { ...rec, storage_path: percorso }, rec.client_id, rec.case_id, "PEC inviata");
}

export type { TipoPec };

/** Apre la casella PEC della sede (per inviare fuori dal controllo periodico). */
export async function apriCasellaSede(admin: Db, officeId: string): Promise<{ casella: Casella; indirizzo: string } | null> {
  const [{ data: sede }, { data: segreti }] = await Promise.all([
    admin.from("offices").select("pec_indirizzo, pec_imap_host, pec_smtp_host").eq("id", officeId).maybeSingle(),
    admin.from("office_secrets").select("pec_password_cifrata").eq("office_id", officeId).maybeSingle(),
  ]);
  if (!sede?.pec_indirizzo || !segreti?.pec_password_cifrata) return null;
  const casella = await apriCasella({
    indirizzo: sede.pec_indirizzo,
    password: decifra(segreti.pec_password_cifrata),
    imapHost: sede.pec_imap_host,
    smtpHost: sede.pec_smtp_host,
  });
  return { casella, indirizzo: sede.pec_indirizzo };
}
