"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Ricarica i dati della pagina ogni tot secondi (nuovi messaggi WhatsApp senza premere «aggiorna»).
 * Solo con la scheda in primo piano e mai mentre si sta scrivendo: il testo già scritto resta com'è.
 */
export function AggiornaDaSolo({ secondi = 20 }: { secondi?: number }) {
  const router = useRouter();
  useEffect(() => {
    const staScrivendo = () => {
      const a = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
      return !!a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT") && !!a.value;
    };
    const aggiorna = () => {
      if (document.visibilityState === "visible" && !staScrivendo()) router.refresh();
    };
    const t = setInterval(aggiorna, secondi * 1000);
    // tornando sulla scheda dopo un po' si vede subito la situazione aggiornata
    document.addEventListener("visibilitychange", aggiorna);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aggiorna);
    };
  }, [router, secondi]);
  return null;
}
