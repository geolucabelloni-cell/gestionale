"use client";
import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { eliminaCliente } from "@/app/(app)/clienti/actions";

export function EliminaCliente({ clientId }: { clientId: string }) {
  const [inCorso, avvia] = useTransition();
  return (
    <button
      className="btn-danger"
      disabled={inCorso}
      onClick={() => {
        if (confirm("Spostare il cliente nel cestino, con diario, pratiche, documenti e pagamenti?\nSi può ripristinare dalla pagina Cestino per 30 giorni, poi viene cancellato definitivamente.")) {
          avvia(async () => {
            const r = await eliminaCliente(clientId);
            if (r?.errore) alert(r.errore);
          });
        }
      }}
    >
      <Trash2 size={16} /> Elimina
    </button>
  );
}
