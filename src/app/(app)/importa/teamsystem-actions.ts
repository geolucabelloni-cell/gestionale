"use server";

import { createClient } from "@/lib/supabase/server";
import { richiediRuolo } from "@/lib/auth";
import { importazioneAttiva } from "@/lib/impostazioni";
import { romaToISO } from "@/lib/tempo";
import type { ClienteTS, ImpegnoTS, NotaTS, PagamentoTS, PraticaTS } from "@/lib/teamsystem";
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
    const { data, error } = await supabase.from(tabella).select("id, codice_esterno").eq("office_id", officeId).in("codice_esterno", codici.slice(i, i + 150));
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
      indirizzo: c.indirizzo,
      citta: c.citta,
      cap: c.cap,
      telefono: c.telefono,
      email: c.email,
      note_generali: c.note_generali,
      tags: c.soloDaPratiche ? ["importato", "da completare"] : ["importato"],
      created_by: p.id,
    }));
    const { error, count } = await supabase.from("clients").upsert(righe, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
    if (error) return { errore: error.message };
    return { mappa: await leggiMappa(supabase, "clients", officeId, righe.map((r) => r.codice_esterno)), inseriti: count ?? 0 };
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
    return { mappa: await leggiMappa(supabase, "cases", officeId, righe.map((r) => r.codice_esterno)), inseriti: count ?? 0 };
  } catch (e) {
    return errore(e);
  }
}

export async function tsNote(officeId: string, note: NotaTS[], clienti: Mappa): Promise<Esito<null>> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const righe = note
      .filter((n) => clienti["ts:" + n.chiaveCliente])
      .map((n) => ({
        office_id: SEGNAPOSTO,
        client_id: clienti["ts:" + n.chiaveCliente],
        codice_esterno: ("ts:" + n.codice).slice(0, 250),
        numero: 0,
        data_visita: n.data,
        testo: n.testo.slice(0, 20000),
        origine: "sistema" as const,
        author_id: p.id,
      }));
    const { error, count } = await supabase.from("client_notes").upsert(righe, { onConflict: "office_id,codice_esterno", ignoreDuplicates: true, count: "exact" });
    return error ? { errore: error.message } : { inseriti: count ?? 0 };
  } catch (e) {
    return errore(e);
  }
}

export async function tsImpegni(officeId: string, impegni: ImpegnoTS[], clienti: Mappa, pratiche: Mappa): Promise<Esito<null>> {
  try {
    const { supabase } = await autorizza(officeId);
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
        stato: (i.fatto ? "fatto" : "da_fare") as Database["public"]["Enums"]["stato_attivita"],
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
        .in("codice_esterno", codici.slice(i, i + 200).map((c) => "ts:" + c));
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
  documenti: { codice: string; clientId: string; folderId: string | null; nome: string; storagePath: string; mime: string; dimensione: number; titolo: string | null }[],
): Promise<Esito<null>> {
  try {
    const { p, supabase } = await autorizza(officeId);
    const { error, count } = await supabase.from("documents").upsert(
      documenti.map((d) => ({
        office_id: SEGNAPOSTO,
        client_id: d.clientId,
        folder_id: d.folderId,
        codice_esterno: "ts:" + d.codice,
        nome: d.nome,
        storage_path: d.storagePath,
        mime_type: d.mime,
        dimensione: d.dimensione,
        origine: "teamsystem",
        ai_tipo_documento: d.titolo,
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
