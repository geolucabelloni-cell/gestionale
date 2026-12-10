import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { strToU8, zipSync } from "fflate";
import type { Database, Json } from "@/lib/database.types";
import { BUCKET } from "@/lib/documenti";
import { esportaTabelle } from "@/lib/esporta-dati";
import { oggiRoma } from "@/lib/tempo";

type Db = SupabaseClient<Database>;
export const BUCKET_BACKUP = "backup";
export const GIORNI_COPIE_DATI = 90;
const PARALLELI = 20;

export type StatoBackup = {
  avvio: string;
  fine: string;
  dati: string | null; // nome del file con la copia dei dati
  copiati: number; // documenti copiati in questo giro
  mancanti: number; // documenti il cui file non esiste più nell'archivio
  errori: number;
  daCopiare: number; // documenti ancora in attesa (il giro successivo riprende da qui)
  messaggio?: string;
};

/** Copia di tutti i dati (CSV in uno ZIP) nello spazio di backup; elimina le copie più vecchie di 90 giorni. */
export async function copiaDati(admin: Db, adesso = new Date(), nomeFile?: string) {
  const file: Record<string, Uint8Array> = {};
  const conteggi = await esportaTabelle(admin, null, (nome, csv) => (file[nome] = strToU8(csv)));
  file["LEGGIMI.txt"] = strToU8(
    [`COPIA NOTTURNA DEI DATI – ${adesso.toLocaleString("it-IT", { timeZone: "Europe/Rome" })}`, "Ogni .csv si apre con Excel (punto e virgola, UTF-8).", "", ...conteggi].join("\r\n"),
  );
  const nome = `dati/${nomeFile ?? oggiRoma()}.zip`;
  const up = await admin.storage.from(BUCKET_BACKUP).upload(nome, zipSync(file, { level: 6 }), { contentType: "application/zip", upsert: true });
  if (up.error) throw new Error("Copia dei dati non salvata: " + up.error.message);

  const limite = new Date(adesso.getTime() - GIORNI_COPIE_DATI * 86_400_000).toISOString().slice(0, 10);
  const { data: vecchie } = await admin.storage.from(BUCKET_BACKUP).list("dati", { limit: 1000 });
  const daTogliere = (vecchie ?? []).filter((f) => /^\d{4}-\d{2}-\d{2}\.zip$/.test(f.name) && f.name.slice(0, 10) < limite).map((f) => `dati/${f.name}`);
  if (daTogliere.length) await admin.storage.from(BUCKET_BACKUP).remove(daTogliere);
  return nome;
}

/**
 * Copia nello spazio di backup i documenti non ancora copiati (stesso percorso).
 * La copia avviene dentro Supabase, senza scaricare i file. Si ferma alla scadenza
 * e riprende al giro successivo: la prima volta, con molti documenti, servono più giri.
 */
export async function copiaDocumenti(admin: Db, scadenza: number) {
  const esito = { copiati: 0, mancanti: 0, errori: 0 };
  const falliti = new Set<string>();
  while (Date.now() < scadenza) {
    let q = admin.from("documents").select("id, storage_path").is("backup_at", null).order("created_at").limit(300);
    if (falliti.size) q = q.not("id", "in", `(${[...falliti].join(",")})`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data.length) break;
    const fatti: string[] = [];
    for (let i = 0; i < data.length && Date.now() < scadenza; i += PARALLELI) {
      await Promise.all(
        data.slice(i, i + PARALLELI).map(async (d) => {
          const r = await admin.storage.from(BUCKET).copy(d.storage_path, d.storage_path, { destinationBucket: BUCKET_BACKUP });
          const msg = r.error?.message ?? "";
          if (!r.error || /exists|duplicate/i.test(msg)) {
            esito.copiati++;
            fatti.push(d.id);
          } else if (/not.?found/i.test(msg)) {
            esito.mancanti++; // il file originale non c'è: segnato per non riprovarlo ogni notte
            fatti.push(d.id);
            console.error("[backup] file mancante:", d.storage_path);
          } else {
            esito.errori++;
            falliti.add(d.id);
            console.error("[backup] copia non riuscita:", d.storage_path, msg);
          }
        }),
      );
    }
    if (fatti.length) {
      const { error: e2 } = await admin.from("documents").update({ backup_at: new Date().toISOString() }).in("id", fatti);
      if (e2) throw new Error(e2.message);
    }
    if (falliti.size > 200) break; // troppi errori: meglio fermarsi e segnalarlo
  }
  const { count } = await admin.from("documents").select("id", { count: "exact", head: true }).is("backup_at", null);
  return { ...esito, daCopiare: count ?? 0 };
}

/**
 * Il giro completo: prima i dati, poi i documenti fino alla scadenza. Salva lo stato per la pagina Rete.
 * `soloDocumenti`: per i giri successivi di «Copia tutto adesso» (i dati sono già stati copiati nel primo).
 */
export async function eseguiBackup(admin: Db, secondi = 240, soloDocumenti = false): Promise<StatoBackup> {
  const avvio = new Date();
  const scadenza = avvio.getTime() + secondi * 1000;
  let stato: StatoBackup;
  try {
    const prima = soloDocumenti ? ((await admin.from("impostazioni_rete").select("valore").eq("chiave", "backup_stato").maybeSingle()).data?.valore as StatoBackup | null) : null;
    const dati = prima?.dati ?? (await copiaDati(admin, avvio));
    const doc = await copiaDocumenti(admin, scadenza);
    stato = { avvio: avvio.toISOString(), fine: new Date().toISOString(), dati, ...doc };
  } catch (e) {
    console.error("[backup]", e);
    stato = {
      avvio: avvio.toISOString(),
      fine: new Date().toISOString(),
      dati: null,
      copiati: 0,
      mancanti: 0,
      errori: 1,
      daCopiare: -1,
      messaggio: e instanceof Error ? e.message : "Errore sconosciuto",
    };
  }
  await admin.from("impostazioni_rete").upsert({ chiave: "backup_stato", valore: stato as unknown as NonNullable<Json>, aggiornato_at: new Date().toISOString(), aggiornato_da: null });
  return stato;
}
