"use client";

import { useState, useTransition } from "react";
import { Sparkles, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { aiRiassunto } from "@/app/(app)/clienti/actions";
import { dataOra } from "@/lib/format";

/** Riassunto di tutto il diario, salvato nella scheda: si legge subito e si aggiorna quando servono le novità. */
export function RiassuntoDiario(p: { clientId: string; testo: string | null; aggiornatoIl: string | null; noteAllora: number | null; noteTotali: number; aiAttiva: boolean; className?: string }) {
  const [aperto, setAperto] = useState(true);
  const [errore, setErrore] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  const nuove = p.testo && p.noteAllora !== null ? Math.max(0, p.noteTotali - p.noteAllora) : 0;

  if (p.noteTotali === 0) return null;
  const genera = () =>
    avvia(async () => {
      setErrore(null);
      const r = await aiRiassunto(p.clientId);
      if (r.errore) setErrore(r.errore);
      setAperto(true);
    });

  return (
    <section className={`card border-violet-200 bg-gradient-to-br from-violet-50/60 to-white ${p.className ?? "mb-6"}`}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Sparkles size={18} className="text-violet-600" />
        <h2 className="font-semibold">Riassunto del diario</h2>
        {p.aggiornatoIl && <span className="text-xs text-slate-500">aggiornato il {dataOra(p.aggiornatoIl)}</span>}
        {nuove > 0 && <span className="badge bg-amber-100 text-amber-800">{nuove === 1 ? "1 nota nuova" : `${nuove} note nuove`} da includere</span>}
        <span className="flex-1" />
        {p.aiAttiva ? (
          <button className="btn-ai py-1.5" disabled={inCorso} onClick={genera}>
            <RefreshCw size={14} className={inCorso ? "animate-spin" : ""} /> {inCorso ? "Sto leggendo il diario…" : p.testo ? "Aggiorna riassunto" : "Crea riassunto"}
          </button>
        ) : (
          <span className="text-xs text-slate-500">Il riassunto richiede l&apos;AI attiva</span>
        )}
        {p.testo && (
          <button className="btn-ghost px-2" onClick={() => setAperto(!aperto)} aria-label={aperto ? "Chiudi riassunto" : "Apri riassunto"}>
            {aperto ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        )}
      </div>
      {errore && <p className="px-4 pb-3 text-sm text-red-600">{errore}</p>}
      {p.testo && aperto && <div className="border-t border-violet-100 px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">{p.testo}</div>}
      {!p.testo && !errore && p.aiAttiva && (
        <p className="border-t border-violet-100 px-4 py-3 text-sm text-slate-500">
          L&apos;AI legge tutte le note ({p.noteTotali}), le pratiche e i pagamenti e prepara una sintesi di poche righe: situazione, cronologia, documenti mancanti, pagamenti e prossimi passi.
        </p>
      )}
    </section>
  );
}
