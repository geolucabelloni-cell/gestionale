"use server";

import { createClient } from "@/lib/supabase/server";
import { richiediRuolo } from "@/lib/auth";
import { importazioneAttiva } from "@/lib/impostazioni";
import { oggiRoma, romaToISO } from "@/lib/tempo";
import type { ClienteTS, DubbioTS, ImpegnoTS, NotaTS, PagamentoTS, PraticaTS } from "@/lib/teamsystem";
import { AiNonConfigurata, classificaNomiDocumenti, estraiDatiDocumento, mimeSupportatoDaAi, suggerisciAbbinamenti, type DatiDocumento } from "@/lib/ai/claude";
import type { Database } from "@/lib/database.types";

/**
 * Importazione dal backup TeamSystem, a blocchi.
 * Ogni record ha un codice esterno ("ts:...") e viene inserito solo se non esiste già:
 * l'importazione si può interrompere e ripetere senza creare doppioni.
 */

const SEGNAPOSTO = "00000000-0000-0000-0000-000000000000"; // la sede vera la imposta il database dal cliente
type Mappa = Record<string, string>; // codice esterno → id

async function autorizza(officeId: string) {
  const p = await richiediRuolo("admin_rete");
  const supabase = await createClient();
  if (!(await importazioneAttiva(supabase))) throw new Error("Importazione disattivata");
  const { data } = await supabase.from("offices").select("id").eq("id", officeId).maybeSingle();
  if (!data) throw new Error("Sede non valida");
  return { p, supabase };
}

type Esito<T = Mappa> = { mappa?: T; inseriti?: number; errore?: string };
const errore = (e: unknown): { errore: string } => ({ errore: e instanceof Error ? e.message : String(e) });

/** Restituisce codice esterno → id per i codici indicati (anche quelli già presenti da un'importazione precedente). */
async function leggiMappa(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tabella: "clients" | "cases" | "folders",
  officeId: string,
  codici: string[],
): Promise<Mappa> {
  const mappa: Mappa = {};
  if (tabella === "folders") return mappa;
  for (let i = 0; i < codici.length; i += 150) {
    const { data, error } = await supabase
      .from(tabella)
      .select("id, codice_esterno")
      .eq("office_id", officeId)
      .in("codice_esterno", codici.slice(i, i + 150));
    if (error) throw error;
    for (const r of data ?? []) if (r.codice_esterno) mappa[r.codice_esterno] = r.id;
  }
  return mappa;
}

export async function tsClienti(officeId: string, clienti: ClienteTS[]): Promise<Esito> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const righe = clienti.map((c) => ({
      office_id: officeId,
      codice_esterno: "ts:" + c.chiave,
      cognome: c.cognome,
      nome: c.nome,
      data_nascita: c.data_nascita,
      luogo_nascita: c.luogo_nascita,
      codice_fiscale: c.codice_fiscale,
      sesso: c.sesso,
      passaporto_numero: c.passaporto_numero,
      indirizzo: c.indirizzo,
      citta: c.citta,
      cap: c.cap,
      telefono: c.telefono,
      email: c.email,
      note_generali: c.note_generali,
      tags: [...(c.soloDaPratiche ? ["importato", "da completare"] : ["importato"]), ...(c.tags ?? [])],
      created_by: p.id,
    }));
    const { error, count } = await supabase.from("clients").upsert(righe, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
    if (error) return { errore: error.message };
    return {
      mappa: await leggiMappa(
        supabase,
        "clients",
        officeId,
        righe.map((r) => r.codice_esterno),
      ),
      inseriti: count ?? 0,
    };
  } catch (e) {
    return errore(e);
  }
}

export async function tsPratiche(officeId: string, pratiche: PraticaTS[], clienti: Mappa): Promise<Esito> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const righe = pratiche
      .filter((x) => clienti["ts:" + x.chiaveCliente])
      .map((x) => ({
        office_id: SEGNAPOSTO,
        client_id: clienti["ts:" + x.chiaveCliente],
        codice_esterno: "ts:" + x.codice,
        tipo: x.tipo,
        stato: x.stato as Database["public"]["Enums"]["stato_pratica"],
        data_apertura: x.data_apertura ?? undefined,
        riferimento_esterno: x.riferimento,
        descrizione: x.descrizione,
        compenso: x.compenso,
        created_by: p.id,
      }));
    const { error, count } = await supabase.from("cases").upsert(righe, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
    if (error) return { errore: error.message };
    return {
      mappa: await leggiMappa(
        supabase,
        "cases",
        officeId,
        righe.map((r) => r.codice_esterno),
      ),
      inseriti: count ?? 0,
    };
  } catch (e) {
    return errore(e);
  }
}

export async function tsNote(officeId: string, note: NotaTS[], clienti: Mappa, pratiche: Mappa = {}): Promise<Esito<null>> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const righe = note
      .filter((n) => clienti["ts:" + n.chiaveCliente])
      .map((n) => ({
        office_id: SEGNAPOSTO,
        client_id: clienti["ts:" + n.chiaveCliente],
        case_id: n.codicePratica ? (pratiche["ts:" + n.codicePratica] ?? null) : null,
        codice_esterno: ("ts:" + n.codice).slice(0, 250),
        numero: 0,
        data_visita: n.data,
        testo: n.testo.slice(0, 20000),
        origine: "sistema" as const,
        author_id: p.id,
      }));
    const { error, count } = await supabase
      .from("client_notes")
      .upsert(righe, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
    return error ? { errore: error.message } : { inseriti: count ?? 0 };
  } catch (e) {
    return errore(e);
  }
}

export async function tsImpegni(officeId: string, impegni: ImpegnoTS[], clienti: Mappa, pratiche: Mappa): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
    const oggi = oggiRoma();
    const attivita = impegni
      .filter((i) => i.tipo === "attivita")
      .map((i) => ({
        office_id: officeId,
        client_id: i.chiaveCliente ? (clienti["ts:" + i.chiaveCliente] ?? null) : null,
        case_id: i.codicePratica ? (pratiche["ts:" + i.codicePratica] ?? null) : null,
        codice_esterno: ("ts:" + i.codice).slice(0, 250),
        titolo: i.titolo,
        descrizione: i.descrizione,
        scadenza: i.data,
        priorita: (i.importante ? "alta" : "normale") as Database["public"]["Enums"]["priorita"],
        // le attività con data già passata sono storia: arrivano come fatte, altrimenti risulterebbero migliaia di scadute
        stato: (i.fatto || (i.data !== null && i.data < oggi) ? "fatto" : "da_fare") as Database["public"]["Enums"]["stato_attivita"],
        origine: "importazione",
      }));
    const appuntamenti = impegni
      .filter((i) => i.tipo === "appuntamento" && i.data)
      .map((i) => {
        const inizio = romaToISO(i.data!, i.ora ?? "09:00");
        return {
          office_id: officeId,
          client_id: i.chiaveCliente ? (clienti["ts:" + i.chiaveCliente] ?? null) : null,
          nominativo: i.chiaveCliente && clienti["ts:" + i.chiaveCliente] ? null : "Da TeamSystem",
          case_id: i.chiaveCliente && clienti["ts:" + i.chiaveCliente] && i.codicePratica ? (pratiche["ts:" + i.codicePratica] ?? null) : null,
          codice_esterno: ("ts:" + i.codice).slice(0, 250),
          titolo: i.titolo,
          tipo: /udienza/i.test(i.descrizione ?? "") ? "Udienza" : "Altro",
          luogo: /udienza/i.test(i.descrizione ?? "") ? "Tribunale" : "In sede",
          inizio,
          fine: new Date(new Date(inizio).getTime() + i.durata * 60000).toISOString(),
          stato: (i.fatto ? "completato" : "programmato") as Database["public"]["Enums"]["stato_appuntamento"],
          note: i.descrizione,
        };
      });
    let inseriti = 0;
    if (attivita.length) {
      const r = await supabase.from("tasks").upsert(attivita, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
      if (r.error) return { errore: r.error.message };
      inseriti += r.count ?? 0;
    }
    if (appuntamenti.length) {
      const r = await supabase.from("appointments").upsert(appuntamenti, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
      if (r.error) return { errore: r.error.message };
      inseriti += r.count ?? 0;
    }
    return { inseriti };
  } catch (e) {
    return errore(e);
  }
}

export async function tsPagamenti(officeId: string, pagamenti: PagamentoTS[], clienti: Mappa, pratiche: Mappa): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
    // i pagamenti uno alla volta: il numero di ricevuta progressivo è assegnato dal database
    let inseriti = 0;
    for (const x of pagamenti) {
      const client_id = clienti["ts:" + x.chiaveCliente];
      if (!client_id) continue;
      const { error } = await supabase.from("payments").insert({
        office_id: SEGNAPOSTO,
        client_id,
        case_id: x.codicePratica ? (pratiche["ts:" + x.codicePratica] ?? null) : null,
        codice_esterno: ("ts:" + x.codice).slice(0, 250),
        data: x.data,
        importo: x.importo,
        metodo: x.metodo as Database["public"]["Enums"]["metodo_pagamento"],
        descrizione: x.descrizione,
        anno: 0,
        numero_ricevuta: 0,
      });
      if (!error) inseriti++;
      else if (error.code !== "23505") return { errore: error.message, inseriti }; // 23505 = già importato
    }
    return { inseriti };
  } catch (e) {
    return errore(e);
  }
}

/** Cartella "TeamSystem" del cliente e una sottocartella per pratica; restituisce chiave → id cartella. */
export async function tsCartelle(officeId: string, richieste: { clientId: string; chiave: string; nomePratica: string | null }[]): Promise<Esito> {
  try {
    const { supabase } = await autorizza(officeId);
    const mappa: Mappa = {};
    const perCliente = new Map<string, typeof richieste>();
    for (const r of richieste) perCliente.set(r.clientId, [...(perCliente.get(r.clientId) ?? []), r]);
    for (const [clientId, lista] of perCliente) {
      const { data: esistenti } = await supabase.from("folders").select("id, nome, parent_id").eq("client_id", clientId);
      let radice = esistenti?.find((f) => !f.parent_id && f.nome === "TeamSystem")?.id;
      if (!radice) {
        const { data, error } = await supabase.from("folders").insert({ client_id: clientId, office_id: SEGNAPOSTO, nome: "TeamSystem" }).select("id").single();
        if (error) return { errore: error.message };
        radice = data.id;
      }
      for (const r of lista) {
        if (!r.nomePratica) {
          mappa[r.chiave] = radice;
          continue;
        }
        const nome = r.nomePratica.replace(/[/\\]/g, "-").slice(0, 120);
        let id = esistenti?.find((f) => f.parent_id === radice && f.nome.toLowerCase() === nome.toLowerCase())?.id;
        if (!id) {
          const ins = await supabase.from("folders").insert({ client_id: clientId, office_id: SEGNAPOSTO, parent_id: radice, nome }).select("id").single();
          if (ins.error && ins.error.code !== "23505") return { errore: ins.error.message };
          id = ins.data?.id ?? (await supabase.from("folders").select("id").eq("parent_id", radice).ilike("nome", nome).single()).data?.id;
        }
        mappa[r.chiave] = id!;
      }
    }
    return { mappa };
  } catch (e) {
    return errore(e);
  }
}

/**
 * Collega alla loro pratica i documenti già importati (es. da un'importazione precedente
 * fatta quando i documenti non avevano ancora la pratica). Tocca solo quelli senza pratica.
 */
export async function tsCollegaDocumentiPratiche(officeId: string, voci: { codice: string; caseId: string }[]): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
    const perPratica = new Map<string, string[]>();
    for (const v of voci) perPratica.set(v.caseId, [...(perPratica.get(v.caseId) ?? []), "ts:" + v.codice]);
    let collegati = 0;
    for (const [caseId, codici] of perPratica) {
      for (let i = 0; i < codici.length; i += 200) {
        const { data, error } = await supabase
          .from("documents")
          .update({ case_id: caseId })
          .eq("office_id", officeId)
          .is("case_id", null)
          .in("codice_esterno", codici.slice(i, i + 200))
          .select("id");
        if (error) return { errore: error.message };
        collegati += data?.length ?? 0;
      }
    }
    return { inseriti: collegati };
  } catch (e) {
    return errore(e);
  }
}

/** Quali documenti (per codice TeamSystem) sono già stati importati: servono per riprendere senza ricaricarli. */
export async function tsDocumentiPresenti(officeId: string, codici: string[]): Promise<Esito<string[]>> {
  try {
    const { supabase } = await autorizza(officeId);
    const presenti: string[] = [];
    for (let i = 0; i < codici.length; i += 200) {
      const { data, error } = await supabase
        .from("documents")
        .select("codice_esterno")
        .eq("office_id", officeId)
        .in(
          "codice_esterno",
          codici.slice(i, i + 200).map((c) => "ts:" + c),
        );
      if (error) return { errore: error.message };
      for (const d of data ?? []) presenti.push(d.codice_esterno!.slice(3));
    }
    return { mappa: presenti };
  } catch (e) {
    return errore(e);
  }
}

export async function tsRegistraDocumenti(
  officeId: string,
  documenti: {
    codice: string;
    clientId: string;
    caseId: string | null;
    folderId: string | null;
    nome: string;
    storagePath: string;
    mime: string;
    dimensione: number;
    titolo: string | null;
    riepilogo: string | null;
  }[],
): Promise<Esito<null>> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const { error, count } = await supabase.from("documents").upsert(
      documenti.map((d) => ({
        office_id: SEGNAPOSTO,
        client_id: d.clientId,
        case_id: d.caseId,
        folder_id: d.folderId,
        codice_esterno: "ts:" + d.codice,
        nome: d.nome,
        storage_path: d.storagePath,
        mime_type: d.mime,
        dimensione: d.dimensione,
        origine: "teamsystem",
        ai_tipo_documento: d.titolo,
        ai_riepilogo: d.riepilogo,
        uploaded_by: p.id,
      })),
      { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" },
    );
    return error ? { errore: error.message } : { inseriti: count ?? 0 };
  } catch (e) {
    return errore(e);
  }
}

/** Aggiunge ai clienti le etichette ricavate dai codici pratica (es. 1922 → "1922SS"), senza doppioni. */
export async function tsEtichette(officeId: string, voci: { id: string; tags: string[] }[]): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
    const { data, error } = await supabase.rpc("aggiungi_etichette", { dati: voci });
    return error ? { errore: error.message } : { inseriti: data ?? 0 };
  } catch (e) {
    return errore(e);
  }
}

// ---------------------------------------------------------------------
// AI durante l'importazione
// ---------------------------------------------------------------------
const erroreAi = (e: unknown) => ({ errore: e instanceof AiNonConfigurata ? "AI non configurata" : e instanceof Error ? e.message : "Errore AI" });

/** Cartella per ogni documento ricavata dal solo nome del file (non legge il contenuto). */
export async function tsClassificaDocumenti(
  officeId: string,
  voci: { codice: string; nome: string; titolo: string | null }[],
): Promise<{ cartelle?: Record<string, string>; errore?: string }> {
  try {
    await autorizza(officeId);
    return { cartelle: await classificaNomiDocumenti(voci.slice(0, 400)) };
  } catch (e) {
    return erroreAi(e);
  }
}

export async function tsSuggerisciAbbinamenti(
  officeId: string,
  dubbi: DubbioTS[],
): Promise<{ scelte?: Record<string, { scelta: string; certo: boolean }>; errore?: string }> {
  try {
    await autorizza(officeId);
    const r = await suggerisciAbbinamenti(dubbi.slice(0, 80));
    const valide = new Map(dubbi.map((d) => [d.base, new Set(d.candidati.map((c) => c.chiave))]));
    return {
      scelte: Object.fromEntries(
        r
          .filter((x) => valide.has(x.base) && (x.scelta === "nuovo" || valide.get(x.base)!.has(x.scelta)))
          .map((x) => [x.base, { scelta: x.scelta, certo: x.certo }]),
      ),
    };
  } catch (e) {
    return erroreAi(e);
  }
}

const CAMPI_ANAGRAFICI = [
  "codice_fiscale",
  "data_nascita",
  "luogo_nascita",
  "cittadinanza",
  "sesso",
  "passaporto_numero",
  "passaporto_scadenza",
  "permesso_tipo",
  "permesso_numero",
  "permesso_scadenza",
] as const;
type CampoAnagrafico = (typeof CAMPI_ANAGRAFICI)[number];
export type PropostaDati = {
  clientId: string;
  documento: string;
  tipo: string;
  campi: Partial<Record<CampoAnagrafico, { attuale: string | null; nuovo: string }>>;
};

/** Legge un passaporto/permesso con l'AI e propone i dati che mancano o sono più recenti di quelli in anagrafica. */
export async function tsLeggiDocumento(
  officeId: string,
  clientId: string,
  nomeDocumento: string,
  mime: string,
  base64: string,
): Promise<{ proposta?: PropostaDati | null; errore?: string }> {
  try {
    const { supabase } = await autorizza(officeId);
    if (!mimeSupportatoDaAi(mime)) return { proposta: null };
    const { data: c } = await supabase.from("clients").select(CAMPI_ANAGRAFICI.join(", ")).eq("id", clientId).single();
    if (!c) return { errore: "Cliente non trovato" };
    const attuali = c as unknown as Record<CampoAnagrafico, string | null>;
    const letti: DatiDocumento = await estraiDatiDocumento(base64, mime);
    const campi: PropostaDati["campi"] = {};
    for (const k of CAMPI_ANAGRAFICI) {
      const nuovo = (letti as Record<string, string | null>)[k];
      if (!nuovo) continue;
      const attuale = attuali[k];
      const scadenza = k.endsWith("_scadenza");
      // proponi se manca, oppure (per le scadenze) se il documento è più recente
      if (!attuale || (scadenza && nuovo > attuale)) campi[k] = { attuale, nuovo };
    }
    return { proposta: Object.keys(campi).length ? { clientId, documento: nomeDocumento, tipo: letti.tipo_documento, campi } : null };
  } catch (e) {
    return erroreAi(e);
  }
}

/** Applica ai clienti i dati approvati (solo i campi anagrafici previsti). */
export async function tsApplicaDati(officeId: string, voci: { clientId: string; campi: Partial<Record<CampoAnagrafico, string>> }[]): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
    let inseriti = 0;
    for (const v of voci) {
      const dati = Object.fromEntries(
        Object.entries(v.campi).filter(([campo, x]) => (CAMPI_ANAGRAFICI as readonly string[]).includes(campo) && typeof x === "string" && x.length < 100),
      ) as Database["public"]["Tables"]["clients"]["Update"];
      if (!Object.keys(dati).length) continue;
      const { error } = await supabase.from("clients").update(dati).eq("id", v.clientId);
      if (!error) inseriti++;
    }
    return { inseriti };
  } catch (e) {
    return errore(e);
  }
}

/** Cartelle principali del cliente per nome (es. «Documenti di identità»), create se mancano. Chiave: "<clientId>|<nome>". */
export async function tsCartelleStandard(officeId: string, richieste: { clientId: string; nome: string }[]): Promise<Esito> {
  try {
    const { supabase } = await autorizza(officeId);
    const mappa: Mappa = {};
    const clientIds = [...new Set(richieste.map((r) => r.clientId))];
    const esistenti = new Map<string, string>();
    for (let i = 0; i < clientIds.length; i += 100) {
      const { data } = await supabase
        .from("folders")
        .select("id, client_id, nome")
        .in("client_id", clientIds.slice(i, i + 100))
        .is("parent_id", null);
      for (const f of data ?? []) esistenti.set(`${f.client_id}|${f.nome.toLowerCase()}`, f.id);
    }
    for (const r of richieste) {
      const k = `${r.clientId}|${r.nome}`;
      if (mappa[k]) continue;
      let id = esistenti.get(`${r.clientId}|${r.nome.toLowerCase()}`);
      if (!id) {
        const ins = await supabase.from("folders").insert({ client_id: r.clientId, office_id: SEGNAPOSTO, nome: r.nome }).select("id").single();
        if (ins.error && ins.error.code !== "23505") return { errore: ins.error.message };
        id =
          ins.data?.id ??
          (await supabase.from("folders").select("id").eq("client_id", r.clientId).is("parent_id", null).ilike("nome", r.nome).single()).data?.id;
        if (id) esistenti.set(`${r.clientId}|${r.nome.toLowerCase()}`, id);
      }
      if (id) mappa[k] = id;
    }
    return { mappa };
  } catch (e) {
    return errore(e);
  }
}

/**
 * Cartelle «PEC / 10OTT25» (come in TeamSystem) per le PEC e le ricevute del backup, una per giorno.
 * Chiave della mappa: "<clientId>|PEC|<giorno>" (giorno vuoto = direttamente in «PEC»).
 */
export async function tsCartellePec(officeId: string, richieste: { clientId: string; giorno: string | null }[]): Promise<Esito> {
  try {
    const { supabase } = await autorizza(officeId);
    const mappa: Mappa = {};
    const trova = async (clientId: string, nome: string, parent: string | null) => {
      let q = supabase.from("folders").select("id").eq("client_id", clientId).ilike("nome", nome);
      q = parent ? q.eq("parent_id", parent) : q.is("parent_id", null);
      return (await q.maybeSingle()).data?.id ?? null;
    };
    const ottieni = async (clientId: string, nome: string, parent: string | null) => {
      const id = await trova(clientId, nome, parent);
      if (id) return id;
      const ins = await supabase.from("folders").insert({ client_id: clientId, office_id: SEGNAPOSTO, nome, parent_id: parent }).select("id").single();
      if (ins.error && ins.error.code !== "23505") throw new Error(ins.error.message);
      return ins.data?.id ?? (await trova(clientId, nome, parent));
    };
    const radici = new Map<string, string | null>();
    for (const r of richieste) {
      const k = `${r.clientId}|PEC|${r.giorno ?? ""}`;
      if (mappa[k]) continue;
      if (!radici.has(r.clientId)) radici.set(r.clientId, await ottieni(r.clientId, "PEC", null));
      const radice = radici.get(r.clientId)!;
      if (!radice) continue;
      const id = r.giorno ? await ottieni(r.clientId, r.giorno, radice) : radice;
      if (id) mappa[k] = id;
    }
    return { mappa };
  } catch (e) {
    return errore(e);
  }
}

const NOMI_SEZIONE: Record<string, string> = { ricorso: "Ricorso", penale: "Penale" };
const NOMI_TIPO: Record<string, string> = { acconto: "Acconto", saldo: "Saldo", pagato: "Pagamento" };

/**
 * Pagamenti scritti nelle note delle pratiche di TeamSystem (vedi lib/pagamenti-note.ts).
 * - compenso della pratica = somma dei preventivi scritti in cima (il «Valore» di TeamSystem non conta); se il compenso
 *   è stato cambiato a mano nel gestionale (diverso dal Valore importato), non si tocca;
 * - pagamenti: nessun numero di ricevuta (sono storici); si possono rieseguire senza doppioni.
 */
export async function tsPagamentiNote(
  officeId: string,
  voci: {
    codice: string;
    compenso: number | null;
    valoreTS: number | null;
    pagamenti: { chiave: string; sezione: string; tipo: string; importo: number; data: string | null; metodo: string; riga: string }[];
  }[],
): Promise<{ errore?: string; pagamenti?: number; compensi?: number; nonTrovate?: string[]; compensiManuali?: string[] }> {
  try {
    const { supabase } = await autorizza(officeId);
    const { data: pratiche, error } = await supabase
      .from("cases")
      .select("id, client_id, office_id, compenso, data_apertura, codice_esterno")
      .eq("office_id", officeId)
      .in("codice_esterno", voci.map((v) => "ts:" + v.codice));
    if (error) return { errore: error.message };
    const perCodice = new Map((pratiche ?? []).map((p) => [p.codice_esterno!.slice(3), p]));
    const nonTrovate: string[] = [];
    const compensiManuali: string[] = [];
    let compensi = 0;
    const righe: Database["public"]["Tables"]["payments"]["Insert"][] = [];
    for (const v of voci) {
      const p = perCodice.get(v.codice);
      if (!p) {
        nonTrovate.push(v.codice);
        continue;
      }
      const attuale = p.compenso === null ? null : Number(p.compenso);
      if (attuale === null || attuale === v.valoreTS || attuale === v.compenso) {
        if (attuale !== v.compenso) {
          const { error: e2 } = await supabase.from("cases").update({ compenso: v.compenso }).eq("id", p.id);
          if (e2) return { errore: e2.message };
          compensi++;
        }
      } else compensiManuali.push(v.codice);
      for (const x of v.pagamenti)
        righe.push({
          office_id: p.office_id,
          client_id: p.client_id,
          case_id: p.id,
          codice_esterno: ("ts-nota:" + x.chiave).slice(0, 250),
          data: x.data ?? p.data_apertura,
          importo: x.importo,
          metodo: x.metodo as Database["public"]["Enums"]["metodo_pagamento"],
          descrizione: `${NOMI_TIPO[x.tipo] ?? "Pagamento"}${NOMI_SEZIONE[x.sezione] ? ` – ${NOMI_SEZIONE[x.sezione]}` : ""} (dalle note di TeamSystem: «${x.riga.slice(0, 120)}»)`,
          anno: 0,
          numero_ricevuta: 0,
        });
    }
    let inseriti = 0;
    for (let i = 0; i < righe.length; i += 300) {
      const { error: e3, count } = await supabase.from("payments").upsert(righe.slice(i, i + 300), { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
      if (e3) return { errore: e3.message, pagamenti: inseriti };
      inseriti += count ?? 0;
    }
    return { pagamenti: inseriti, compensi, nonTrovate, compensiManuali };
  } catch (e) {
    return errore(e);
  }
}
