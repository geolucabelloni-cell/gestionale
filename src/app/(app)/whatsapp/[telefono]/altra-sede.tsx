"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { spostaClienteQui, trasferisciChat } from "../actions";

/** La chat è di un cliente registrato in un'altra sede: niente doppioni, si trasferisce la chat o si sposta il cliente. */
export function AvvisoAltraSede(p: {
  officeId: string;
  sedeQui: string;
  telefono: string;
  cliente: { id: string; nome: string; cognome: string; sede: string } | null;
  sedeCliente: string;
}) {
  const [esito, setEsito] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  const router = useRouter();
  const esegui = (f: () => Promise<{ errore?: string; ok?: string; url?: string }>) =>
    avvia(async () => {
      const r = await f();
      setEsito(r.errore ?? r.ok ?? null);
      if (r.url) router.push(r.url);
      router.refresh();
    });
  return (
    <div className="card mb-4 border-amber-300 bg-amber-50 p-4 text-sm" role="alert">
      <div className="flex items-start gap-2">
        <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber-700" />
        <div className="flex-1">
          {p.cliente ? (
            <>
              <div className="font-medium">
                È cliente della sede {p.sedeCliente}: {p.cliente.cognome} {p.cliente.nome}
              </div>
              <div className="mt-1 text-slate-600">Per non creare un doppione, scegli dove deve stare.</div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn-primary" disabled={inCorso} onClick={() => esegui(() => trasferisciChat(p.officeId, p.telefono, p.cliente!.id))}>
                  Trasferisci la chat alla sede {p.sedeCliente}
                </button>
                <button
                  className="btn-secondary"
                  disabled={inCorso}
                  onClick={() => {
                    if (confirm(`Spostare ${p.cliente!.cognome} ${p.cliente!.nome} con pratiche, documenti e diario nella sede ${p.sedeQui}?`))
                      esegui(() => spostaClienteQui(p.officeId, p.telefono, p.cliente!.id));
                  }}
                >
                  Sposta il cliente in questa sede
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="font-medium">Risulta cliente della sede {p.sedeCliente}.</div>
              <div className="mt-1 text-slate-600">
                Non lavori in quella sede: chiedi alla sede centrale (o a chi segue entrambe le sedi) di trasferire la chat, invece di creare una nuova
                anagrafica.
              </div>
            </>
          )}
          {esito && <div className="mt-2 text-xs text-slate-700">{esito}</div>}
        </div>
      </div>
    </div>
  );
}
