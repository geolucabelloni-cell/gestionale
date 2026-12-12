"use client";

import { useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import { BlobReader, BlobWriter, TextWriter, ZipReader, configure, type Entry, type FileEntry } from "@zip.js/zip.js";
import { Archive, CheckCircle2, Pause, Play, AlertTriangle, Database, FileStack, Sparkles } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  abbinaDocumento,
  cartellaDaNome,
  costruisciModello,
  daEscludere,
  isRicevutaPec,
  tipoMime,
  type ModelloTS,
  type OrdineNomi,
  type Riga,
  type ScelteAbbinamento,
} from "@/lib/teamsystem";
import { leggiFileTag, type RigaTag } from "@/lib/tag-teamsystem";
import { isDocumentoPec, nomeCartellaData } from "@/lib/cartelle-pec";
import { PagamentiDalleNote } from "./pagamenti-note";
import {
  tsCartelle,
  tsCartellePec,
  tsCartelleStandard,
  tsClassificaDocumenti,
  tsClienti,
  tsCollegaDocumentiPratiche,
  tsDocumentiPresenti,
  tsImpegni,
  tsNote,
  tsPagamenti,
  tsPratiche,
  tsRegistraDocumenti,
} from "./teamsystem-actions";
import { SezioneDatiDocumenti, SezioneDubbi, SezioneRiassunti } from "./sezioni-ai";

configure({ useWebWorkers: false });

const FOGLI = ["Anagrafiche", "Pratiche", "Documenti", "Impegni", "Movimenti"] as const;
const MAX_FILE = 50 * 1024 * 1024;
const PARALLELI = 4;
type Mappa = Record<string, string>;
export type DocDaCaricare = {
  entry: FileEntry;
  codice: string;
  nome: string;
  chiaveCliente: string;
  codicePratica: string | null;
  titolo: string | null;
  data: string | null;
  dimensione: number;
};

const mb = (b: number) => (b / 1024 / 1024).toLocaleString("it-IT", { maximumFractionDigits: 0 }) + " MB";
const nomeSicuro = (n: string) =>
  n
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9._ -]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 120) || "file";
const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

async function leggiCsv(entry: FileEntry): Promise<Riga[]> {
  let testo = await entry.getData(new TextWriter("utf-8"));
  if (testo.includes("�")) testo = await entry.getData(new TextWriter("windows-1252"));
  return Papa.parse<Riga>(testo, { header: true, delimiter: ";", skipEmptyLines: "greedy", transformHeader: (h) => h.trim() }).data;
}

export function ImportaBackup({ sedi, aiAttiva }: { sedi: { id: string; nome: string }[]; aiAttiva: boolean }) {
  const [sede, setSede] = useState(sedi[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState<Record<(typeof FOGLI)[number], Riga[]> | null>(null);
  const [voci, setVoci] = useState<FileEntry[]>([]);
  const [ordine, setOrdine] = useState<OrdineNomi>("cognome_nome");
  const [saltaPec, setSaltaPec] = useState(false);
  const [esportazione, setEsportazione] = useState<{ nome: string; righe: Riga[] } | null>(null);
  const [fileTag, setFileTag] = useState<{ nome: string; righe: RigaTag[]; errore?: string } | null>(null);
  const [scelte, setScelte] = useState<ScelteAbbinamento>({});
  const [smista, setSmista] = useState(true);
  const [smistaAi, setSmistaAi] = useState(aiAttiva);
  const cartelleAi = useRef(new Map<string, string>()); // codice documento → cartella decisa dall'AI (non ripetere dopo una pausa)
  const [stato, setStato] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [mappe, setMappe] = useState<{ clienti: Mappa; pratiche: Mappa } | null>(null);
  const [esitoDati, setEsitoDati] = useState<string | null>(null);
  const [scartati, setScartati] = useState<string[]>([]);
  const [docProgresso, setDocProgresso] = useState<{
    fatti: number;
    totale: number;
    byte: number;
    byteTotali: number;
    saltati: number;
    errori: string[];
    inizio: number;
    aggiornato: number;
  } | null>(null);
  const [inCorso, setInCorso] = useState(false);
  const pausa = useRef(false);
  const [inPausa, setInPausa] = useState(false);

  const modello: ModelloTS | null = useMemo(
    () =>
      csv
        ? costruisciModello(
            {
              anagrafiche: csv.Anagrafiche,
              pratiche: csv.Pratiche,
              documenti: csv.Documenti,
              impegni: csv.Impegni,
              movimenti: csv.Movimenti,
              esportazione: esportazione?.righe,
              tag: fileTag?.righe,
            },
            ordine,
            oggi(),
            scelte,
          )
        : null,
    [csv, ordine, esportazione, fileTag, scelte],
  );

  const documenti = useMemo(() => {
    if (!modello) return null;
    const perCodice = new Map(modello.pratiche.map((p) => [p.codice, p]));
    const abbinati: DocDaCaricare[] = [];
    let pec = 0,
      esclusi = 0,
      orfani = 0,
      troppoGrandi = 0;
    for (const e of voci) {
      const a = abbinaDocumento(modello, e.filename, perCodice);
      if (!a) continue;
      if (daEscludere(a.nome)) {
        esclusi++;
        continue;
      }
      if (!a.chiaveCliente) {
        orfani++;
        continue;
      }
      if (e.uncompressedSize > MAX_FILE) {
        troppoGrandi++;
        continue;
      }
      if (isRicevutaPec(a.nome)) {
        pec++;
        if (saltaPec) continue;
      }
      abbinati.push({
        entry: e,
        codice: a.codice,
        nome: a.nome,
        chiaveCliente: a.chiaveCliente,
        codicePratica: a.codicePratica,
        titolo: a.titolo,
        data: a.data,
        dimensione: e.uncompressedSize,
      });
    }
    return { abbinati, pec, esclusi, orfani, troppoGrandi, byte: abbinati.reduce((s, d) => s + d.dimensione, 0) };
  }, [modello, voci, saltaPec]);

  async function apriZip(f: File) {
    setErrore(null);
    setCsv(null);
    setMappe(null);
    setEsitoDati(null);
    setDocProgresso(null);
    setStato("Lettura dell'indice dello ZIP…");
    try {
      const lettore = new ZipReader(new BlobReader(f));
      const tutte: Entry[] = await lettore.getEntries();
      const file = tutte.filter((e): e is FileEntry => !e.directory);
      const fogli = {} as Record<(typeof FOGLI)[number], Riga[]>;
      for (const nome of FOGLI) {
        const e = file.find((x) => new RegExp(`(^|/)dati/${nome}\\.csv$`, "i").test(x.filename));
        if (!e) throw new Error(`Nel backup manca dati/${nome}.csv: è il backup completo di TeamSystem?`);
        setStato(`Lettura di ${nome}.csv…`);
        fogli[nome] = await leggiCsv(e);
      }
      setFile(f);
      setVoci(file.filter((e) => /(^|\/)documenti\//i.test(e.filename)));
      setCsv(fogli);
      setStato(null);
    } catch (e) {
      setStato(null);
      setErrore(e instanceof Error ? e.message : "ZIP non leggibile");
    }
  }

  /**
   * Esegue un blocco; se il database rifiuta il blocco lo divide a metà fino a isolare le righe difettose,
   * che vengono saltate e segnalate: una riga sbagliata non ferma l'importazione.
   */
  async function aBlocchi<T, R extends { errore?: string; mappa?: Mappa | null; inseriti?: number }>(
    lista: T[],
    dimensione: number,
    etichetta: string,
    descrivi: (x: T) => string,
    fn: (blocco: T[]) => Promise<R>,
    scartati: string[],
  ) {
    const mappa: Mappa = {};
    let inseriti = 0;
    const esegui = async (blocco: T[]): Promise<void> => {
      const r = await fn(blocco);
      if (!r.errore) {
        Object.assign(mappa, r.mappa ?? {});
        inseriti += r.inseriti ?? 0;
        return;
      }
      if (/disattivata|autorizzat|Sede non valida/i.test(r.errore)) throw new Error(r.errore);
      if (blocco.length === 1) {
        scartati.push(`${etichetta} – ${descrivi(blocco[0])}: ${r.errore}`);
        return;
      }
      const meta = Math.ceil(blocco.length / 2);
      await esegui(blocco.slice(0, meta));
      await esegui(blocco.slice(meta));
    };
    for (let i = 0; i < lista.length; i += dimensione) {
      setStato(`${etichetta}: ${Math.min(i + dimensione, lista.length).toLocaleString("it-IT")} di ${lista.length.toLocaleString("it-IT")}`);
      await esegui(lista.slice(i, i + dimensione));
    }
    return { mappa, inseriti };
  }

  async function importaDati() {
    if (!modello) return;
    setInCorso(true);
    setErrore(null);
    setScartati([]);
    const scarti: string[] = [];
    try {
      const c = await aBlocchi(
        modello.clienti,
        400,
        "Clienti",
        (x) => x.nominativo,
        (b) => tsClienti(sede, b),
        scarti,
      );
      const clienti = c.mappa;
      const p = await aBlocchi(
        modello.pratiche,
        400,
        "Pratiche",
        (x) => `pratica ${x.codice}`,
        (b) => tsPratiche(sede, b, clienti),
        scarti,
      );
      const pratiche = p.mappa;
      const n = await aBlocchi(
        modello.note,
        500,
        "Diario",
        (x) => `nota del ${x.data}`,
        (b) => tsNote(sede, b, clienti, pratiche),
        scarti,
      );
      const i = await aBlocchi(
        modello.impegni,
        500,
        "Impegni",
        (x) => x.titolo,
        (b) => tsImpegni(sede, b, clienti, pratiche),
        scarti,
      );
      const g = await aBlocchi(
        modello.pagamenti,
        100,
        "Pagamenti",
        (x) => `${x.importo} € del ${x.data}`,
        (b) => tsPagamenti(sede, b, clienti, pratiche),
        scarti,
      );
      setMappe({ clienti, pratiche });
      setEsitoDati(
        `Fatto: ${c.inseriti} clienti nuovi, ${Object.keys(pratiche).length} pratiche, ${n.inseriti} note, ${i.inseriti} impegni, ${g.inseriti} pagamenti (quelli già importati in precedenza sono stati saltati)${scarti.length ? `. ${scarti.length} righe con dati non validi sono state saltate: vedi l'elenco.` : "."}`,
      );
    } catch (e) {
      setErrore(e instanceof Error ? e.message : "Errore");
    } finally {
      setScartati(scarti);
      setStato(null);
      setInCorso(false);
    }
  }

  async function importaDocumenti() {
    if (!documenti || !mappe) return;
    setInCorso(true);
    setErrore(null);
    pausa.current = false;
    setInPausa(false);
    const supabase = createClient();
    const tutti = documenti.abbinati.filter((d) => mappe.clienti["ts:" + d.chiaveCliente]);
    // documenti già importati in passato: si collegano alla loro pratica (se non lo erano)
    const daCollegare = tutti.flatMap((d) => {
      const caseId = d.codicePratica ? mappe.pratiche["ts:" + d.codicePratica] : undefined;
      return caseId ? [{ codice: d.codice, caseId }] : [];
    });
    if (daCollegare.length) {
      setStato("Collegamento dei documenti alle pratiche…");
      for (let i = 0; i < daCollegare.length; i += 1000) await tsCollegaDocumentiPratiche(sede, daCollegare.slice(i, i + 1000));
    }
    // salta quelli già caricati in una sessione precedente
    setStato("Controllo dei documenti già importati…");
    const presenti = new Set<string>();
    for (let i = 0; i < tutti.length; i += 1000) {
      const r = await tsDocumentiPresenti(
        sede,
        tutti.slice(i, i + 1000).map((d) => d.codice),
      );
      if (r.errore) {
        setErrore(r.errore);
        setInCorso(false);
        setStato(null);
        return;
      }
      r.mappa!.forEach((c) => presenti.add(c));
    }
    const coda = tutti.filter((d) => !presenti.has(d.codice));

    // cartella di ogni documento: regole sul nome del file, poi l'AI per i nomi poco chiari
    const cartellaDi = new Map<string, string>();
    if (smista) {
      const incerti: DocDaCaricare[] = [];
      for (const d of coda) {
        if (isDocumentoPec(d.nome, d.titolo)) continue; // vanno in «PEC / giorno», senza smistamento
        const c = cartellaDaNome(d.nome, d.titolo) ?? cartelleAi.current.get(d.codice);
        if (c) cartellaDi.set(d.codice, c);
        else incerti.push(d);
      }
      if (smistaAi && aiAttiva && incerti.length) {
        for (let i = 0; i < incerti.length && !pausa.current; i += 400) {
          setStato(
            `L'AI sta smistando i documenti dal nome: ${Math.min(i + 400, incerti.length).toLocaleString("it-IT")} di ${incerti.length.toLocaleString("it-IT")}`,
          );
          const r = await tsClassificaDocumenti(
            sede,
            incerti.slice(i, i + 400).map((d) => ({ codice: d.codice, nome: d.nome, titolo: d.titolo })),
          );
          if (r.errore) {
            setErrore(`Smistamento AI non disponibile (${r.errore}): i documenti non riconosciuti andranno nella cartella «TeamSystem».`);
            break;
          }
          for (const [codice, cartella] of Object.entries(r.cartelle ?? {})) {
            cartelleAi.current.set(codice, cartella);
            cartellaDi.set(codice, cartella);
          }
        }
      }
    }
    const prog = {
      fatti: tutti.length - coda.length,
      totale: tutti.length,
      byte: 0,
      byteTotali: coda.reduce((s, d) => s + d.dimensione, 0),
      saltati: 0,
      errori: [] as string[],
      inizio: Date.now(),
      aggiornato: Date.now(),
    };
    setDocProgresso({ ...prog });
    setStato(null);
    if (pausa.current) {
      setInCorso(false);
      return;
    }

    const cartelle: Mappa = {};
    const registrare: Parameters<typeof tsRegistraDocumenti>[1] = [];
    const svuota = async () => {
      if (!registrare.length) return;
      const lotto = registrare.splice(0, registrare.length);
      const r = await tsRegistraDocumenti(sede, lotto);
      if (r.errore) prog.errori.push(`Registrazione di ${lotto.length} documenti: ${r.errore}`);
    };

    let indice = 0;
    const lavora = async () => {
      while (indice < coda.length && !pausa.current) {
        const blocco = coda.slice(indice, indice + 40);
        indice += blocco.length;
        // cartelle necessarie per questo blocco: quelle standard del cliente (es. «Documenti di identità»)
        // oppure, se il documento non è stato riconosciuto, «TeamSystem / Pratica N»
        const destinazione = (d: DocDaCaricare) => {
          const c = cartellaDi.get(d.codice);
          const clientId = mappe.clienti["ts:" + d.chiaveCliente];
          // PEC e ricevute: «PEC / 10OTT25», con la data del documento, come in TeamSystem
          if (isDocumentoPec(d.nome, d.titolo)) {
            const giorno = d.data ? nomeCartellaData(d.data) : null;
            return { std: "pec" as const, chiave: `${clientId}|PEC|${giorno ?? ""}`, clientId, giorno };
          }
          return c && c !== "TeamSystem"
            ? { std: true as const, chiave: `${clientId}|${c}`, clientId, nome: c }
            : {
                std: false as const,
                chiave: `${d.chiaveCliente}|${d.codicePratica ?? ""}`,
                clientId,
                nomePratica: d.codicePratica ? `Pratica ${d.codicePratica}` : null,
              };
        };
        const dest = blocco.map(destinazione).filter((x) => !cartelle[x.chiave]);
        const pec = dest.filter((x) => x.std === "pec").map((x) => ({ clientId: x.clientId, giorno: (x as { giorno: string | null }).giorno }));
        const std = dest.filter((x) => x.std === true).map((x) => ({ clientId: x.clientId, nome: (x as { nome: string }).nome }));
        const ts = dest
          .filter((x) => !x.std)
          .map((x) => ({ clientId: x.clientId, chiave: x.chiave, nomePratica: (x as { nomePratica: string | null }).nomePratica }));
        if (pec.length) {
          const r = await tsCartellePec(sede, pec);
          if (r.errore) prog.errori.push("Cartelle PEC: " + r.errore);
          else Object.assign(cartelle, r.mappa);
        }
        if (std.length) {
          const r = await tsCartelleStandard(sede, std);
          if (r.errore) prog.errori.push("Cartelle: " + r.errore);
          else Object.assign(cartelle, r.mappa);
        }
        if (ts.length) {
          const r = await tsCartelle(sede, [...new Map(ts.map((x) => [x.chiave, x])).values()]);
          if (r.errore) prog.errori.push("Cartelle: " + r.errore);
          else Object.assign(cartelle, r.mappa);
        }
        for (const d of blocco) {
          if (pausa.current) break;
          const clientId = mappe.clienti["ts:" + d.chiaveCliente];
          const mime = tipoMime(d.nome);
          const nome = d.nome.replace(/\.(\w+)_(\d+_?)?$/, ".$1"); // "file.pdf_" / "file.pdf_1_" → "file.pdf"
          const percorso = `${sede}/${clientId}/ts-${d.codice}-${nomeSicuro(nome)}`;
          try {
            const blob = await d.entry.getData(new BlobWriter(mime));
            const up = await supabase.storage.from("documenti").upload(percorso, blob, { contentType: mime });
            if (up.error && !/exists|Duplicate/i.test(up.error.message)) throw up.error;
            const pratica = d.codicePratica ? modello?.pratiche.find((p) => p.codice === d.codicePratica) : null;
            registrare.push({
              codice: d.codice,
              clientId,
              caseId: d.codicePratica ? (mappe.pratiche["ts:" + d.codicePratica] ?? null) : null,
              folderId: cartelle[destinazione(d).chiave] ?? null,
              nome,
              storagePath: percorso,
              mime,
              dimensione: d.dimensione,
              titolo: d.titolo,
              riepilogo: pratica ? `Da TeamSystem – pratica ${pratica.codice} (${pratica.tipo})` : "Da TeamSystem",
            });
            prog.byte += d.dimensione;
            prog.fatti++;
          } catch (e) {
            prog.saltati++;
            if (prog.errori.length < 200) prog.errori.push(`${d.nome}: ${e instanceof Error ? e.message : "errore"}`);
          }
          if (registrare.length >= 25) await svuota();
          prog.aggiornato = Date.now();
          setDocProgresso({ ...prog, errori: [...prog.errori] });
        }
      }
    };

    // blocca lo spegnimento dello schermo durante il caricamento, se il browser lo consente
    let blocco: { release: () => Promise<void> } | null = null;
    try {
      blocco =
        (await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen")) ??
        null;
    } catch {
      /* non disponibile */
    }
    await Promise.all(Array.from({ length: PARALLELI }, lavora));
    await svuota();
    await blocco?.release().catch(() => undefined);
    setDocProgresso({ ...prog, errori: [...prog.errori] });
    setInCorso(false);
  }

  const percentuale = docProgresso ? Math.round((docProgresso.fatti / Math.max(1, docProgresso.totale)) * 100) : 0;
  const stima = (() => {
    if (!docProgresso || docProgresso.byte < 5 * 1024 * 1024) return null;
    const secondi = (docProgresso.aggiornato - docProgresso.inizio) / 1000;
    const resto = ((docProgresso.byteTotali - docProgresso.byte) / docProgresso.byte) * secondi;
    return resto > 3600 ? `circa ${Math.round(resto / 3600)} ore` : `circa ${Math.max(1, Math.round(resto / 60))} minuti`;
  })();

  return (
    <div className="space-y-5">
      <section className="card space-y-3 p-5">
        <h2 className="flex items-center gap-2 font-semibold">
          <Archive size={18} /> 1. Scegli il file ZIP del backup
        </h2>
        <p className="text-sm text-slate-600">
          Non serve estrarlo: il gestionale legge direttamente lo ZIP dal tuo computer, che deve restare acceso con questa pagina aperta fino alla fine.
        </p>
        {sedi.length > 1 && (
          <div className="max-w-sm">
            <label className="label">Sede in cui importare</label>
            <select className="input" value={sede} onChange={(e) => setSede(e.target.value)} disabled={inCorso || !!mappe}>
              {sedi.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          </div>
        )}
        <label className={`btn-secondary cursor-pointer ${inCorso ? "pointer-events-none opacity-50" : ""}`}>
          <Archive size={16} /> {file ? `Cambia file (${file.name})` : "Scegli il file .zip"}
          <input type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => e.target.files?.[0] && apriZip(e.target.files[0])} />
        </label>
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <div className="font-medium">Facoltativo: file anagrafiche esportato da TeamSystem (ExportAnagrafiche.csv)</div>
          <p className="text-xs text-slate-500">
            Completa i clienti con cognome e nome separati, sesso, documento d&apos;identità e codice anagrafica di TeamSystem.
          </p>
          <label className={`btn-secondary mt-2 cursor-pointer py-1 text-xs ${inCorso || mappe ? "pointer-events-none opacity-50" : ""}`}>
            {esportazione ? `${esportazione.nome}: ${esportazione.righe.length} anagrafiche` : "Scegli il file .csv"}
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const testo = await f.text();
                setEsportazione({
                  nome: f.name,
                  righe: Papa.parse<Riga>(testo, {
                    header: true,
                    delimiter: ";",
                    skipEmptyLines: "greedy",
                    transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
                  }).data,
                });
              }}
            />
          </label>
        </div>
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <div className="font-medium">Facoltativo: file dei tag esportato da TeamSystem (tag_teamsystem.csv)</div>
          <p className="text-xs text-slate-500">
            Colonne «Codice anagrafica; Denominazione; Cognome; Nome; Codice fiscale; Tag». I codici dello studio (es. 2770SS) e gli altri tag diventano
            etichette del cliente; i numeri di telefono completano il telefono mancante o vanno nelle note.
          </p>
          <label className={`btn-secondary mt-2 cursor-pointer py-1 text-xs ${inCorso || mappe ? "pointer-events-none opacity-50" : ""}`}>
            {fileTag ? `${fileTag.nome}: ${fileTag.righe.length} anagrafiche con tag` : "Scegli il file .csv"}
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const r = leggiFileTag(await f.text());
                setFileTag({ nome: f.name, righe: r.righe, errore: r.errore });
              }}
            />
          </label>
          {fileTag?.errore && <p className="mt-1 text-xs text-red-600">{fileTag.errore}</p>}
        </div>
        {stato && <p className="animate-pulse text-sm text-brand-700">{stato}</p>}
        {errore && <p className="text-sm text-red-600">{errore}</p>}
      </section>

      {modello && documenti && (
        <section className="card space-y-4 p-5">
          <h2 className="font-semibold">2. Cosa contiene il backup</h2>
          <div className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Clienti", modello.clienti.length],
              ["Pratiche", modello.pratiche.length],
              ["Note del diario", modello.note.length],
              ["Impegni", modello.impegni.length],
              ["Pagamenti", modello.pagamenti.length],
              ["Documenti", documenti.abbinati.length],
            ].map(([k, n]) => (
              <div key={k} className="rounded-lg bg-slate-50 p-3">
                <div className="text-xl font-semibold">{Number(n).toLocaleString("it-IT")}</div>
                <div className="text-xs text-slate-500">{k}</div>
              </div>
            ))}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>
              {modello.clienti.filter((c) => c.daCodiceFiscale).length} nomi divisi in cognome/nome grazie al codice fiscale;{" "}
              {modello.clienti.filter((c) => !c.daCodiceFiscale).length} secondo l&apos;ordine scelto qui sotto.
            </li>
            <li>
              {modello.clienti.filter((c) => c.soloDaPratiche).length} clienti presenti solo nelle pratiche (senza anagrafica): saranno creati con
              l&apos;etichetta «da completare».
            </li>
            <li>
              Documenti: {mb(documenti.byte)} da caricare · {documenti.pec} ricevute PEC · {documenti.orfani} senza cliente (non importati) ·{" "}
              {documenti.esclusi} file di sistema esclusi
              {documenti.troppoGrandi > 0 && ` · ${documenti.troppoGrandi} oltre 50 MB (esclusi)`}
            </li>
          </ul>

          <div className="flex flex-wrap gap-6 text-sm">
            <fieldset className="space-y-1">
              <legend className="label">Nomi senza codice fiscale</legend>
              <label className="flex items-center gap-2">
                <input type="radio" checked={ordine === "cognome_nome"} onChange={() => setOrdine("cognome_nome")} disabled={!!mappe} /> COGNOME NOME (es.
                «GASHI ARDIONIS»)
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={ordine === "nome_cognome"} onChange={() => setOrdine("nome_cognome")} disabled={!!mappe} /> Nome Cognome (es.
                «Noureddine Aabdou»)
              </label>
            </fieldset>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={saltaPec} onChange={(e) => setSaltaPec(e.target.checked)} disabled={inCorso} />
              <span>
                Non importare le ricevute PEC di accettazione/consegna ({documenti.pec})
                <br />
                <span className="text-xs text-slate-500">Le PEC inviate vengono importate comunque.</span>
              </span>
            </label>
          </div>

          <details className="text-sm">
            <summary className="cursor-pointer text-brand-700">Anteprima dei primi 15 clienti</summary>
            <table className="mt-2 w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1">In TeamSystem</th>
                  <th>Cognome</th>
                  <th>Nome</th>
                  <th>Codice fiscale</th>
                  <th>Telefono</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {modello.clienti.slice(0, 15).map((c) => (
                  <tr key={c.chiave}>
                    <td className="py-1">{c.nominativo}</td>
                    <td className="font-medium">{c.cognome}</td>
                    <td>{c.nome}</td>
                    <td>{c.codice_fiscale ?? "—"}</td>
                    <td>{c.telefono ? "+" + c.telefono : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          {fileTag && (
            <div className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="font-medium">Tag da TeamSystem</div>
              <p className="text-slate-600">{modello.avvisi.find((a) => a.startsWith("File dei tag"))}</p>
              <p className="text-xs text-slate-500">
                Esempi:{" "}
                {modello.clienti
                  .filter((c) => c.tags?.length)
                  .slice(0, 4)
                  .map((c) => `${c.cognome} ${c.nome} → ${c.tags!.join(", ")}`)
                  .join(" · ")}
              </p>
              {modello.tagSenzaCliente.length > 0 && (
                <details className="mt-1 text-amber-800">
                  <summary className="cursor-pointer">{modello.tagSenzaCliente.length} anagrafiche con tag non assegnati</summary>
                  <ul className="mt-1 max-h-48 overflow-auto text-xs">
                    {modello.tagSenzaCliente.map((t) => (
                      <li key={t.codice}>
                        {t.codice} · {t.nominativo} · {t.tags.join(", ") || "solo telefono"} — {t.motivo}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {modello.avvisi.length > 0 && (
            <details className="text-sm text-amber-800">
              <summary className="cursor-pointer">{modello.avvisi.length} avvisi</summary>
              <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-xs">
                {modello.avvisi.slice(0, 300).map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {modello && <SezioneDubbi sede={sede} dubbi={modello.dubbi} scelte={scelte} setScelte={setScelte} aiAttiva={aiAttiva} bloccato={inCorso || !!mappe} />}

      {modello && (
        <section className="card space-y-3 p-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <Database size={18} /> 3. Importa i dati
          </h2>
          <p className="text-sm text-slate-600">
            Clienti, pratiche, diario, impegni e pagamenti. Richiede pochi minuti. Si può ripetere: ciò che è già stato importato viene saltato.
          </p>
          {esitoDati && (
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
              <CheckCircle2 size={15} className="mr-1 inline" /> {esitoDati}
            </p>
          )}
          {scartati.length > 0 && (
            <details className="text-sm text-amber-800">
              <summary className="cursor-pointer">{scartati.length} righe saltate perché contengono dati non validi</summary>
              <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-xs">
                {scartati.slice(0, 500).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </details>
          )}
          <button className="btn-primary" disabled={inCorso} onClick={() => void importaDati()}>
            {mappe ? "Ripeti l'importazione dei dati" : "Importa i dati"}
          </button>
        </section>
      )}

      {modello && documenti && (
        <section className={`card space-y-3 p-5 ${mappe ? "" : "opacity-60"}`}>
          <h2 className="flex items-center gap-2 font-semibold">
            <FileStack size={18} /> 4. Importa i documenti
          </h2>
          <p className="text-sm text-slate-600">
            {documenti.abbinati.length.toLocaleString("it-IT")} file ({mb(documenti.byte)}) nella cartella «TeamSystem» di ogni cliente, una sottocartella per
            pratica. Dipende dalla velocità della connessione: può richiedere alcune ore. Puoi mettere in pausa, chiudere e riprendere un altro giorno (prima
            ripeti il passo 3): i file già caricati vengono saltati.
          </p>
          {!mappe && <p className="text-sm text-amber-700">Prima completa il passo 3.</p>}
          <div className="space-y-1 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={smista} onChange={(e) => setSmista(e.target.checked)} disabled={inCorso} />
              <span>
                Smista nelle cartelle del cliente in base al nome del file (Documenti di identità, Permesso di soggiorno, Lavoro e reddito…)
                <br />
                <span className="text-xs text-slate-500">
                  I documenti non riconosciuti vanno in «TeamSystem / Pratica N». Le PEC e le loro ricevute vanno sempre in «PEC / data del documento» (es. PEC / 10OTT25).
                </span>
              </span>
            </label>
            {smista && (
              <label className="ml-6 flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={smistaAi && aiAttiva}
                  disabled={!aiAttiva || inCorso}
                  onChange={(e) => setSmistaAi(e.target.checked)}
                />
                <span>
                  <Sparkles size={13} className="mr-1 inline text-violet-600" />
                  Usa l&apos;AI per i nomi poco chiari (legge solo il nome del file, costo di pochi euro in tutto){!aiAttiva && " – richiede l'AI attiva"}
                </span>
              </label>
            )}
          </div>
          {docProgresso && (
            <div className="space-y-2">
              <div className="h-3 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full bg-brand-500 transition-all" style={{ width: `${percentuale}%` }} />
              </div>
              <p className="text-sm text-slate-700">
                {docProgresso.fatti.toLocaleString("it-IT")} di {docProgresso.totale.toLocaleString("it-IT")} ({percentuale}%) · {mb(docProgresso.byte)}{" "}
                caricati in questa sessione
                {inCorso && stima && ` · mancano ${stima}`}
                {docProgresso.saltati > 0 && ` · ${docProgresso.saltati} non caricati`}
              </p>
              {!inCorso && docProgresso.fatti + docProgresso.saltati >= docProgresso.totale && (
                <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
                  <CheckCircle2 size={15} className="mr-1 inline" /> Importazione dei documenti completata.
                </p>
              )}
              {docProgresso.errori.length > 0 && (
                <details className="text-xs text-amber-800">
                  <summary className="cursor-pointer">
                    <AlertTriangle size={13} className="mr-1 inline" /> {docProgresso.errori.length} problemi (si possono riprovare ripetendo
                    l&apos;importazione)
                  </summary>
                  <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5">
                    {docProgresso.errori.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          <div className="flex gap-2">
            {!inCorso || !docProgresso ? (
              <button className="btn-primary" disabled={!mappe || inCorso} onClick={() => void importaDocumenti()}>
                <Play size={16} /> {docProgresso ? "Riprendi / riprova" : "Importa i documenti"}
              </button>
            ) : (
              <button
                className="btn-secondary"
                disabled={inPausa}
                onClick={() => {
                  pausa.current = true;
                  setInPausa(true);
                }}
              >
                <Pause size={16} /> {inPausa ? "Sto completando i file in corso…" : "Pausa"}
              </button>
            )}
          </div>
        </section>
      )}
      {modello && documenti && (
        <SezioneDatiDocumenti
          sede={sede}
          documenti={documenti.abbinati}
          clienti={mappe?.clienti ?? null}
          nomi={new Map(modello.clienti.map((c) => [c.chiave, `${c.cognome} ${c.nome}`]))}
          aiAttiva={aiAttiva}
        />
      )}
      {modello && csv && <PagamentiDalleNote sede={sede} righe={csv.Pratiche} modello={modello} pronto={!!mappe} />}
      {modello && <SezioneRiassunti clienti={mappe?.clienti ?? null} conNote={new Set(modello.note.map((n) => n.chiaveCliente))} aiAttiva={aiAttiva} />}
    </div>
  );
}
