"use client";

import { useMemo, useRef, useState } from "react";
import { BlobWriter } from "@zip.js/zip.js";
import { Sparkles, UserCheck, IdCard, FileText, Pause, Play, CheckCircle2 } from "lucide-react";
import { documentoDiIdentita, tipoMime, type DubbioTS, type ScelteAbbinamento } from "@/lib/teamsystem";
import { tsApplicaDati, tsLeggiDocumento, tsSuggerisciAbbinamenti, type PropostaDati } from "./teamsystem-actions";
import { aiRiassunto } from "@/app/(app)/clienti/actions";
import type { DocDaCaricare } from "./importa-backup";

type Mappa = Record<string, string>;
const ETICHETTE: Record<string, string> = {
  codice_fiscale: "Codice fiscale",
  data_nascita: "Data di nascita",
  luogo_nascita: "Luogo di nascita",
  cittadinanza: "Cittadinanza",
  sesso: "Sesso",
  passaporto_numero: "N. passaporto",
  passaporto_scadenza: "Scadenza passaporto",
  permesso_tipo: "Tipo permesso",
  permesso_numero: "N. permesso",
  permesso_scadenza: "Scadenza permesso",
};

/** Esegue un lavoro su una lista con N attività in parallelo, interrompibile. */
async function inParallelo<T>(lista: T[], n: number, fermo: () => boolean, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < lista.length && !fermo()) await fn(lista[i++]);
    }),
  );
}

// ---------------------------------------------------------------------
// Abbinamenti da verificare (omonimi e nomi simili)
// ---------------------------------------------------------------------
export function SezioneDubbi(p: { sede: string; dubbi: DubbioTS[]; scelte: ScelteAbbinamento; setScelte: (s: ScelteAbbinamento) => void; aiAttiva: boolean; bloccato: boolean }) {
  const [stato, setStato] = useState<string | null>(null);
  const [daAi, setDaAi] = useState<Set<string>>(new Set());
  if (!p.dubbi.length) return null;
  const valore = (d: DubbioTS) => p.scelte[d.base] ?? d.suggerito;

  async function chiediAi() {
    const nuove = { ...p.scelte };
    const segnate = new Set(daAi);
    for (let i = 0; i < p.dubbi.length; i += 80) {
      setStato(`L'AI sta valutando ${Math.min(i + 80, p.dubbi.length)} di ${p.dubbi.length}…`);
      const r = await tsSuggerisciAbbinamenti(p.sede, p.dubbi.slice(i, i + 80));
      if (r.errore) {
        setStato(r.errore);
        return;
      }
      for (const [base, x] of Object.entries(r.scelte ?? {})) {
        nuove[base] = x.scelta;
        segnate.add(base);
      }
    }
    p.setScelte(nuove);
    setDaAi(segnate);
    setStato("Proposte dell'AI applicate: controllale prima di importare.");
  }

  return (
    <section className="card space-y-3 p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <UserCheck size={18} /> Abbinamenti da verificare ({p.dubbi.length})
      </h2>
      <p className="text-sm text-slate-600">
        Nomi delle pratiche che non corrispondono con certezza a una sola anagrafica: omonimi (stesso nome, persone diverse) o nomi scritti in modo simile. Scegli a chi appartengono; «Nuovo cliente» crea
        un&apos;anagrafica a parte.
      </p>
      {p.aiAttiva && (
        <button className="btn-ai" disabled={p.bloccato || !!stato?.startsWith("L'AI")} onClick={() => void chiediAi()}>
          <Sparkles size={16} /> Fatti aiutare dall&apos;AI
        </button>
      )}
      {stato && <p className="text-sm text-violet-700">{stato}</p>}
      <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2">Nome nella pratica</th>
              <th className="px-3 py-2">Perché</th>
              <th className="px-3 py-2">Abbina a</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {p.dubbi.map((d) => (
              <tr key={d.base}>
                <td className="px-3 py-2 font-medium">{d.nome}</td>
                <td className="px-3 py-2 text-xs text-slate-500">{d.motivo === "omonimi" ? "più anagrafiche con questo nome" : "nome simile a un'anagrafica"}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <select className="input py-1 text-xs" value={valore(d)} disabled={p.bloccato} onChange={(e) => p.setScelte({ ...p.scelte, [d.base]: e.target.value })} aria-label={`Abbina ${d.nome}`}>
                      {d.candidati.map((c) => (
                        <option key={c.chiave} value={c.chiave}>
                          {c.descrizione}
                        </option>
                      ))}
                      <option value="nuovo">➕ Nuovo cliente</option>
                    </select>
                    {daAi.has(d.base) && <Sparkles size={13} className="shrink-0 text-violet-500" aria-label="Proposto dall'AI" />}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------
// Dati anagrafici letti da passaporti e permessi
// ---------------------------------------------------------------------
export function SezioneDatiDocumenti(p: { sede: string; documenti: DocDaCaricare[]; clienti: Mappa | null; nomi: Map<string, string>; aiAttiva: boolean }) {
  const candidati = useMemo(
    () => (p.clienti ? p.documenti.filter((d) => documentoDiIdentita(d.nome, d.titolo) && d.dimensione <= 8 * 1024 * 1024 && p.clienti!["ts:" + d.chiaveCliente]) : []),
    [p.documenti, p.clienti],
  );
  const [proposte, setProposte] = useState<(PropostaDati & { nomeCliente: string })[]>([]);
  const [escluse, setEscluse] = useState<Set<string>>(new Set());
  const [prog, setProg] = useState<{ fatti: number; totale: number; errori: number } | null>(null);
  const [inCorso, setInCorso] = useState(false);
  const [esito, setEsito] = useState<string | null>(null);
  const fermo = useRef(false);
  const fatti = useRef(new Set<string>());

  async function leggi() {
    if (!p.clienti) return;
    setInCorso(true);
    fermo.current = false;
    const coda = candidati.filter((d) => !fatti.current.has(d.codice));
    const stato = { fatti: candidati.length - coda.length, totale: candidati.length, errori: 0 };
    setProg({ ...stato });
    await inParallelo(coda, 3, () => fermo.current, async (d) => {
      try {
        const mime = tipoMime(d.nome);
        const blob = await d.entry.getData(new BlobWriter(mime));
        const base64 = await new Promise<string>((ok, ko) => {
          const fr = new FileReader();
          fr.onload = () => ok(String(fr.result).split(",")[1] ?? "");
          fr.onerror = () => ko(fr.error);
          fr.readAsDataURL(blob);
        });
        const r = await tsLeggiDocumento(p.sede, p.clienti!["ts:" + d.chiaveCliente], d.nome, mime, base64);
        if (r.errore) stato.errori++;
        else if (r.proposta) setProposte((x) => [...x, { ...r.proposta!, nomeCliente: p.nomi.get(d.chiaveCliente) ?? "" }]);
        fatti.current.add(d.codice);
      } catch {
        stato.errori++;
      }
      stato.fatti++;
      setProg({ ...stato });
    });
    setInCorso(false);
  }

  async function applica() {
    // più documenti dello stesso cliente: per le scadenze vale la più recente, per gli altri campi la prima letta
    const perCliente = new Map<string, Record<string, string>>();
    proposte.forEach((pr, i) => {
      const campi = perCliente.get(pr.clientId) ?? {};
      for (const [k, v] of Object.entries(pr.campi)) {
        if (escluse.has(`${i}|${k}`) || !v) continue;
        if (!campi[k] || (k.endsWith("_scadenza") && v.nuovo > campi[k])) campi[k] = v.nuovo;
      }
      perCliente.set(pr.clientId, campi);
    });
    const voci = [...perCliente.entries()].map(([clientId, campi]) => ({ clientId, campi }));
    let applicati = 0;
    for (let i = 0; i < voci.length; i += 100) applicati += (await tsApplicaDati(p.sede, voci.slice(i, i + 100))).inseriti ?? 0;
    setEsito(`Anagrafiche aggiornate: ${applicati}.`);
  }

  if (!p.clienti) return null;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <IdCard size={18} /> 5. Completa le anagrafiche da passaporti e permessi (AI)
      </h2>
      <p className="text-sm text-slate-600">
        L&apos;AI legge {candidati.length.toLocaleString("it-IT")} documenti che dal nome sembrano passaporti, permessi o carte d&apos;identità e propone i dati mancanti (o le scadenze più recenti). Nulla
        viene modificato finché non approvi. Costo indicativo: 1–3 centesimi a documento.
      </p>
      {!p.aiAttiva && <p className="text-sm text-amber-700">Richiede l&apos;AI attiva.</p>}
      {prog && (
        <p className="text-sm text-slate-700">
          Letti {prog.fatti} di {prog.totale}
          {prog.errori ? ` · ${prog.errori} non leggibili` : ""} · {proposte.length} proposte
        </p>
      )}
      <div className="flex gap-2">
        {!inCorso ? (
          <button className="btn-ai" disabled={!p.aiAttiva || !candidati.length} onClick={() => void leggi()}>
            <Play size={16} /> {prog ? "Riprendi" : "Leggi i documenti"}
          </button>
        ) : (
          <button className="btn-secondary" onClick={() => (fermo.current = true)}>
            <Pause size={16} /> Pausa
          </button>
        )}
      </div>
      {proposte.length > 0 && (
        <>
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-3 py-2">Cliente</th>
                  <th className="px-3 py-2">Documento</th>
                  <th className="px-3 py-2">Dato</th>
                  <th className="px-3 py-2">Ora</th>
                  <th className="px-3 py-2">Proposto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {proposte.flatMap((pr, i) =>
                  Object.entries(pr.campi).map(([k, v]) => (
                    <tr key={`${i}|${k}`}>
                      <td className="px-3 py-1.5">{pr.nomeCliente}</td>
                      <td className="max-w-48 truncate px-3 py-1.5" title={pr.documento}>
                        {pr.tipo}
                      </td>
                      <td className="px-3 py-1.5">{ETICHETTE[k] ?? k}</td>
                      <td className="px-3 py-1.5 text-slate-400">{v?.attuale ?? "—"}</td>
                      <td className="px-3 py-1.5">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={!escluse.has(`${i}|${k}`)}
                            onChange={(e) => {
                              const s = new Set(escluse);
                              if (e.target.checked) s.delete(`${i}|${k}`);
                              else s.add(`${i}|${k}`);
                              setEscluse(s);
                            }}
                          />
                          <strong>{v?.nuovo}</strong>
                        </label>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <button className="btn-primary" disabled={inCorso} onClick={() => void applica()}>
            Applica i dati selezionati
          </button>
          {esito && (
            <p className="text-sm text-green-700">
              <CheckCircle2 size={15} className="mr-1 inline" /> {esito}
            </p>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------
// Riassunto del diario per tutti i clienti importati
// ---------------------------------------------------------------------
export function SezioneRiassunti(p: { clienti: Mappa | null; conNote: Set<string>; aiAttiva: boolean }) {
  // solo i clienti che hanno un diario da riassumere
  const ids = useMemo(() => [...new Set([...p.conNote].map((k) => p.clienti?.["ts:" + k]).filter((x): x is string => !!x))], [p.clienti, p.conNote]);
  const [prog, setProg] = useState<{ fatti: number; totale: number; errori: number } | null>(null);
  const [inCorso, setInCorso] = useState(false);
  const fermo = useRef(false);
  const fatti = useRef(new Set<string>());

  async function avvia() {
    setInCorso(true);
    fermo.current = false;
    const coda = ids.filter((id) => !fatti.current.has(id));
    const stato = { fatti: ids.length - coda.length, totale: ids.length, errori: 0 };
    setProg({ ...stato });
    await inParallelo(coda, 3, () => fermo.current, async (id) => {
      const r = await aiRiassunto(id);
      if (r.errore) stato.errori++;
      fatti.current.add(id);
      stato.fatti++;
      setProg({ ...stato });
    });
    setInCorso(false);
  }

  if (!p.clienti) return null;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <FileText size={18} /> 6. Prepara il riassunto del diario per tutti i clienti (AI)
      </h2>
      <p className="text-sm text-slate-600">
        Facoltativo: crea subito il «Riassunto del diario» per {ids.length.toLocaleString("it-IT")} clienti (costo indicativo 1–2 centesimi a cliente). In alternativa il riassunto si crea quando apri il
        cliente.
      </p>
      {!p.aiAttiva && <p className="text-sm text-amber-700">Richiede l&apos;AI attiva.</p>}
      {prog && (
        <p className="text-sm text-slate-700">
          {prog.fatti} di {prog.totale}
          {prog.errori ? ` · ${prog.errori} non riusciti (clienti senza note o errore)` : ""}
        </p>
      )}
      {!inCorso ? (
        <button className="btn-ai" disabled={!p.aiAttiva || !ids.length} onClick={() => void avvia()}>
          <Play size={16} /> {prog ? "Riprendi" : "Prepara i riassunti"}
        </button>
      ) : (
        <button className="btn-secondary" onClick={() => (fermo.current = true)}>
          <Pause size={16} /> Pausa
        </button>
      )}
    </section>
  );
}
