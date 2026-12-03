"use client";

import { useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { ripristinaDaCestino } from "./actions";

export function PulsanteRipristina({ tipo, id, clientId }: { tipo: "cliente" | "pratica" | "documento"; id: string; clientId: string }) {
  const [inCorso, avvia] = useTransition();
  return (
    <button
      className="btn-secondary py-1 text-xs"
      disabled={inCorso}
      onClick={() =>
        avvia(async () => {
          const r = await ripristinaDaCestino(tipo, id, clientId);
          if (r.errore) alert(r.errore);
        })
      }
    >
      <RotateCcw size={13} /> Ripristina
    </button>
  );
}
