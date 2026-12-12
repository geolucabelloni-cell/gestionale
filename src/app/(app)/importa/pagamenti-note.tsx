"use client";

import { useMemo, useState } from "react";
import { Wallet } from "lucide-react";
import { leggiPagamentiNote, type EsitoPratica, type PagamentoNota } from "@/lib/pagamenti-note";
import type { ModelloTS, Riga } from "@/lib/teamsystem";
import { euro } from "@/lib/importi";
import { data as fmtData } from "@/lib/format";
import { tsPagamentiNote } from "./teamsystem-actions";

const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const valore = (s: string | undefined) => {
  const n = Number(
    (s ?? "")
      .replace(/\s/g, "")
      .replace(/\.(?=\d{3}(\D|$))/g, "")
      .replace(",", "."),
  );
  return Number.isFinite(n) && n > 0 ? n : null;
};
const dataTS = (s: string | undefined) => {
  const m = (s ?? "").match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};
const SEZIONI: Record<string, string> = { principale: "", ricorso: "Ricorso", penale: "Penale" };

/**
 * 5. Pagamenti scritti nelle note delle pratiche (TeamSystem non li aveva nei movimenti).
 * Anteprima: cosa viene salvato, cosa va verificato, cosa sembra strano. Poi salvataggio, ripetibile senza doppioni.
 */
export function PagamentiDalleNote({ sede, righe, modello, pronto }: { sede: string; righe: Riga[]; modello: ModelloTS; pronto: boolean }) {
  const [esiti, setEsiti] = useState<EsitoPratica[] | null>(null);
  const [scelti, setScelti] = useState<Set<string>>(new Set()); // casi dubbi da salvare (all'inizio: le scelte automatiche)
  const [saltate, setSaltate] = useState<Set<string>>(new Set()); // pratiche da non toccare
  const [stato, setStato] = useState<string | null>(null);
  const [esito, setEsito] = useState<{ pagamenti: number; compensi: number; nonTrovate: number; manuali: number } | null>(null);
  const [inCorso, setInCorso] = useState(false);

  const nomi = useMemo(() => {
    const clienti = new Map(modello.clienti.map((c) => [c.chiave, `${c.cognome} ${c.nome}`]));
    return new Map(modello.pratiche.map((p) => [p.codice, `${clienti.get(p.chiaveCliente) ?? "?"} · ${p.tipo}`]));
  }, [modello]);
  const valori = useMemo(() => new Map(righe.map((r) => [r["Codice pratica"] ?? "", valore(r["Valore(€)"])])), [righe]);

  const analizza = () => {
    const out = righe
      .filter((r) => r["Codice pratica"])
      .map((r) => leggiPagamentiNote(r["Codice pratica"]!, r["Annotazioni"], dataTS(r["Data apertura"]), oggi()))
      .filter((e) => e.pagamenti.length || e.scelte.length || Object.keys(e.preventivi).length || e.problemi.length);
    setEsiti(out);
    setScelti(new Set(out.flatMap((e) => e.scelte.filter((x) => x.incluso).map((x) => x.chiave))));
    setSaltate(new Set());
    setEsito(null);
  };

  const conti = useMemo(() => {
    if (!esiti) return null;
    const attive = esiti.filter((e) => !saltate.has(e.codice));
    const pag = attive.flatMap((e) => e.pagamenti);
    return {
      pratiche: attive.filter((e) => e.pagamenti.length).length,
      pagamenti: pag.length,
      dalDiario: pag.filter((p) => p.dove === "diario").length,
      totale: pag.reduce((s, p) => s + p.importo, 0),
      preventivi: attive.filter((e) => Object.keys(e.preventivi).length).length,
      sezioniExtra: attive.filter((e) => e.preventivi.ricorso || e.preventivi.penale).length,
      doppioni: attive.reduce((s, e) => s + e.doppioni, 0),
      esclusi: attive.reduce((s, e) => s + e.esclusi, 0),
    };
  }, [esiti, saltate]);

  const salva = async () => {
    if (!esiti) return;
    setInCorso(true);
    setEsito(null);
    const voci = esiti
      .filter((e) => !saltate.has(e.codice))
      .map((e) => {
        const prev = Object.values(e.preventivi).reduce((s, x) => s + (x ?? 0), 0);
        return {
          codice: e.codice,
          compenso: prev > 0 ? prev : null,
          valoreTS: valori.get(e.codice) ?? null,
          pagamenti: [...e.pagamenti, ...e.scelte.filter((p) => scelti.has(p.chiave))].map(({ chiave, sezione, tipo, importo, data, metodo, riga }) => ({
            chiave,
            sezione,
            tipo,
            importo,
            data,
            metodo,
            riga,
          })),
        };
      });
    const tot = { pagamenti: 0, compensi: 0, nonTrovate: 0, manuali: 0 };
    for (let i = 0; i < voci.length; i += 100) {
      setStato(`Salvataggio: pratiche ${Math.min(i + 100, voci.length)} di ${voci.length}…`);
      const r = await tsPagamentiNote(sede, voci.slice(i, i + 100));
      if (r.errore) {
        setStato(`Errore: ${r.errore}`);
        setInCorso(false);
        return;
      }
      tot.pagamenti += r.pagamenti ?? 0;
      tot.compensi += r.compensi ?? 0;
      tot.nonTrovate += r.nonTrovate?.length ?? 0;
      tot.manuali += r.compensiManuali?.length ?? 0;
    }
    setEsito(tot);
    setStato(null);
    setInCorso(false);
  };

  const verificare = esiti?.flatMap((e) => (saltate.has(e.codice) ? [] : e.scelte.map((p) => ({ e, p })))) ?? [];
  const scartate = verificare.filter((x) => !scelti.has(x.p.chiave)).length;
  const problemi = esiti?.filter((e) => e.problemi.length) ?? [];
  const riga = (p: PagamentoNota) => (
    <>
      <b>{euro(p.importo)}</b> {p.data ? fmtData(p.data) : "senza data"} · {p.metodo}
      {SEZIONI[p.sezione] && ` · ${SEZIONI[p.sezione]}`} <span className="text-slate-500">«{p.riga}»</span>
    </>
  );

  return (
    <section className="card space-y-4 p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <Wallet size={18} /> 5. Pagamenti scritti nelle note
      </h2>
      <p className="text-sm text-slate-600">
        In TeamSystem preventivi e acconti erano scritti in cima alle note della pratica («PREV 2500», «ACC 500 12.03.23 contanti»). Qui diventano pagamenti
        veri della pratica: il compenso è il preventivo scritto in cima (il campo «Valore» di TeamSystem non conta), ricorsi e penali restano voci separate. I
        pagamenti scritti più avanti nel diario si confrontano con la parte in cima: se sono già lì si ignorano, gli altri si salvano; i pochi casi dubbi li
        decide il gestionale (con il motivo, modificabili). Sono pagamenti storici: <b>nessun numero di ricevuta</b>, correggibili o eliminabili dalla pratica.
        Si può ripetere senza creare doppioni.
      </p>
      {!pronto && (
        <p className="text-sm text-slate-500">
          Le pratiche devono essere già nel gestionale (passo 3, anche fatto in un altro giorno): quelle non trovate vengono segnalate.
        </p>
      )}
      <button className="btn-secondary" disabled={inCorso} onClick={analizza}>
        {esiti ? "Analizza di nuovo" : "Analizza le note"}
      </button>

      {esiti && conti && (
        <>
          <div className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-7">
            {[
              ["Pratiche con pagamenti", conti.pratiche.toLocaleString("it-IT")],
              ["Pagamenti da salvare", conti.pagamenti.toLocaleString("it-IT")],
              ["…di cui dal diario, dentro il preventivo", conti.dalDiario.toLocaleString("it-IT")],
              ["Totale", euro(conti.totale)],
              ["Pratiche con preventivo", conti.preventivi.toLocaleString("it-IT")],
              ["Con ricorso o penale", conti.sezioniExtra.toLocaleString("it-IT")],
              ["Doppioni nel diario (ignorati)", conti.doppioni.toLocaleString("it-IT")],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-50 p-3">
                <div className="text-lg font-semibold">{v}</div>
                <div className="text-xs text-slate-500">{k}</div>
              </div>
            ))}
          </div>
          {conti.esclusi > 0 && (
            <p className="text-xs text-slate-500">
              {conti.esclusi} righe «pagato» riguardano bollettini, marche da bollo, kit o F24: non sono pagamenti allo studio e non vengono salvate.
            </p>
          )}

          {verificare.length > 0 && (
            <details className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-sm">
              <summary className="cursor-pointer font-medium text-amber-900">
                Casi dubbi decisi in automatico: {verificare.length - scartate} salvati, {scartate} scartati (facoltativo: puoi cambiarli)
              </summary>
              <p className="mt-1 text-xs text-amber-800">
                Spuntato = viene salvato. Accanto a ogni riga il motivo della scelta. Dopo il salvataggio i pagamenti storici si possono comunque correggere o
                eliminare dalla pratica.
              </p>
              <div className="mt-2 flex gap-2 text-xs">
                <button className="btn-ghost px-2 py-1" onClick={() => setScelti(new Set(verificare.map((x) => x.p.chiave)))}>
                  Spunta tutti
                </button>
                <button className="btn-ghost px-2 py-1" onClick={() => setScelti(new Set())}>
                  Togli tutti
                </button>
              </div>
              <ul className="mt-2 max-h-96 space-y-1 overflow-auto">
                {verificare.map(({ e, p }) => (
                  <li key={p.chiave}>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={scelti.has(p.chiave)}
                        onChange={(ev) =>
                          setScelti((s) => {
                            const n = new Set(s);
                            if (ev.target.checked) n.add(p.chiave);
                            else n.delete(p.chiave);
                            return n;
                          })
                        }
                      />
                      <span>
                        <span className="font-medium">{nomi.get(e.codice) ?? `Pratica ${e.codice}`}</span> — {riga(p)}
                        <span className="ml-1 text-xs text-amber-800">({p.motivo})</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {problemi.length > 0 && (
            <details className="rounded-lg border border-red-200 bg-red-50/40 p-3 text-sm">
              <summary className="cursor-pointer font-medium text-red-800">Da guardare con calma: {problemi.length} pratiche con qualcosa di insolito</summary>
              <p className="mt-1 text-xs text-red-700">
                I pagamenti di queste pratiche vengono salvati comunque: l&apos;elenco serve per ricontrollarle quando capita (o spunta «salta» per non toccarle
                adesso).
              </p>
              <ul className="mt-2 max-h-96 space-y-2 overflow-auto">
                {problemi.map((e) => (
                  <li key={e.codice}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{nomi.get(e.codice) ?? `Pratica ${e.codice}`}</span>
                      <label className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={saltate.has(e.codice)}
                          onChange={(ev) =>
                            setSaltate((s) => {
                              const n = new Set(s);
                              if (ev.target.checked) n.add(e.codice);
                              else n.delete(e.codice);
                              return n;
                            })
                          }
                        />
                        salta
                      </label>
                    </div>
                    <ul className="ml-4 list-disc text-xs text-slate-700">
                      {e.problemi.map((p) => (
                        <li key={p.chiave + p.messaggio}>{p.messaggio}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <details className="text-sm">
            <summary className="cursor-pointer text-slate-500">Esempi di quello che viene salvato</summary>
            <ul className="mt-2 space-y-1">
              {esiti
                .filter((e) => e.pagamenti.length)
                .slice(0, 12)
                .map((e) => (
                  <li key={e.codice}>
                    <span className="font-medium">{nomi.get(e.codice) ?? `Pratica ${e.codice}`}</span> — compenso{" "}
                    {Object.entries(e.preventivi)
                      .map(([s, v]) => `${euro(v!)}${SEZIONI[s] ? ` (${SEZIONI[s]})` : ""}`)
                      .join(" + ") || "non indicato"}
                    <ul className="ml-4 list-disc text-xs">
                      {e.pagamenti.map((p) => (
                        <li key={p.chiave}>{riga(p)}</li>
                      ))}
                    </ul>
                  </li>
                ))}
            </ul>
          </details>

          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-primary" disabled={inCorso} onClick={salva}>
              Salva i pagamenti ({(conti.pagamenti + verificare.filter((x) => scelti.has(x.p.chiave)).length).toLocaleString("it-IT")})
            </button>
            {stato && <span className="text-sm text-brand-700">{stato}</span>}
          </div>
          {esito && (
            <p className="text-sm text-green-700">
              Fatto: {esito.pagamenti.toLocaleString("it-IT")} pagamenti nuovi, {esito.compensi.toLocaleString("it-IT")} compensi aggiornati dai preventivi.
              {esito.manuali > 0 && ` ${esito.manuali} compensi cambiati a mano nel gestionale lasciati come sono.`}
              {esito.nonTrovate > 0 && ` ${esito.nonTrovate} pratiche non trovate nel gestionale (non importate).`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
