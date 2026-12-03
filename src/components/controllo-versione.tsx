"use client";

import { useEffect, useRef } from "react";

const ESCLUSI = new Set(["versione", "originale", "sovrascrivi", "forza"]);

/**
 * Da mettere dentro i moduli di modifica: memorizza come erano i campi all'apertura,
 * così il server può unire le modifiche di due colleghi che lavorano sulla stessa scheda.
 * Con `conflitto` mostra il pulsante per salvare comunque i propri valori.
 */
export function ControlloVersione({ versione, conflitto, inAttesa }: { versione?: string | null; conflitto?: boolean; inAttesa?: boolean }) {
  const originale = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = originale.current;
    if (!el?.form) return;
    const coppie: [string, string][] = [];
    for (const [k, v] of new FormData(el.form)) if (typeof v === "string" && !ESCLUSI.has(k)) coppie.push([k, v]);
    el.value = JSON.stringify(coppie);
  }, []);
  if (!versione) return null;
  return (
    <>
      <input type="hidden" name="versione" value={versione} />
      {/* senza value/defaultValue: React non deve riscriverlo quando il modulo si aggiorna */}
      <input type="hidden" name="originale" ref={originale} />
      {conflitto && (
        <button type="submit" name="sovrascrivi" value="1" className="btn-secondary border-amber-300 text-amber-800" disabled={inAttesa}>
          Salva comunque i miei valori
        </button>
      )}
    </>
  );
}
