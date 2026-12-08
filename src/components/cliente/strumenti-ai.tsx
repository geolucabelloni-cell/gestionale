"use client";

import { useState } from "react";
import { Sparkles, MessageSquareText } from "lucide-react";
import { RiassuntoDiario } from "./riassunto-diario";
import { PannelloAi } from "./pannello-ai";

type Riassunto = { testo: string | null; aggiornatoIl: string | null; noteAllora: number | null };

/**
 * Pulsanti AI nella barra delle schede: si aprono solo quando servono, così il diario parte più in alto.
 * Sui monitor grandi il riassunto sta già nella colonna a destra, quindi qui il suo pulsante sparisce.
 */
export function StrumentiAi({ clientId, aiAttiva, riassunto, noteTotali }: { clientId: string; aiAttiva: boolean; riassunto: Riassunto; noteTotali: number }) {
  const [aperto, setAperto] = useState<"riassunto" | "domanda" | null>(null);
  const mostraRiassunto = noteTotali > 0 && (aiAttiva || !!riassunto.testo);
  if (!mostraRiassunto && !aiAttiva) return null;
  const alterna = (x: "riassunto" | "domanda") => setAperto(aperto === x ? null : x);
  return (
    <div className="relative flex shrink-0 items-center gap-1.5 pb-1">
      {mostraRiassunto && (
        <button className={`btn-ai px-2.5 py-1 text-xs min-[1600px]:hidden ${aperto === "riassunto" ? "ring-2 ring-violet-300" : ""}`} onClick={() => alterna("riassunto")} aria-label="Riassunto" title="Riassunto del diario">
          <Sparkles size={14} /> <span className="hidden min-[1440px]:inline">Riassunto</span>
        </button>
      )}
      {aiAttiva && (
        <button className={`btn-ai px-2.5 py-1 text-xs ${aperto === "domanda" ? "ring-2 ring-violet-300" : ""}`} onClick={() => alterna("domanda")} aria-label="Chiedi all'AI" title="Chiedi all'AI su questo cliente">
          <MessageSquareText size={14} /> <span className="hidden min-[1440px]:inline">Chiedi all&apos;AI</span>
        </button>
      )}
      {aperto && (
        <div className="absolute top-full right-0 z-30 mt-2 w-[min(40rem,85vw)] shadow-lg">
          {aperto === "riassunto" ? (
            <RiassuntoDiario clientId={clientId} {...riassunto} noteTotali={noteTotali} aiAttiva={aiAttiva} className="" />
          ) : (
            <PannelloAi clientId={clientId} attiva={aiAttiva} className="" />
          )}
        </div>
      )}
    </div>
  );
}
