"use client";

import { useState, useTransition } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { ripristinaDocumento } from "@/app/(app)/clienti/actions";
import { dataOra, dimensione } from "@/lib/format";

export type DocumentoCestino = { id: string; nome: string; dimensione: number | null; eliminato_at: string; eliminato_da_nome: string | null; giorni_rimasti: number };

const GIORNI_CESTINO = 30;

/** Documenti eliminati negli ultimi 30 giorni, con il pulsante per ripristinarli. */
export function CestinoDocumenti({ clientId, documenti, onEsito }: { clientId: string; documenti: DocumentoCestino[]; onEsito: (r: { errore?: string; ok?: string }) => void }) {
  const [aperto, setAperto] = useState(false);
  const [inCorso, avvia] = useTransition();
  if (!documenti.length) return null;
  return (
    <div className="space-y-2">
      <button className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700" onClick={() => setAperto(!aperto)}>
        <Trash2 size={14} /> Cestino ({documenti.length}) {aperto ? "▾" : "▸"}
      </button>
      {aperto && (
        <div className="card divide-y divide-slate-100 bg-slate-50/50">
          <p className="px-4 py-2 text-xs text-slate-500">I documenti eliminati restano qui per {GIORNI_CESTINO} giorni, poi vengono cancellati definitivamente.</p>
          {documenti.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="truncate text-slate-600 line-through decoration-slate-300">{d.nome}</div>
                <div className="text-xs text-slate-400">
                  Eliminato il {dataOra(d.eliminato_at)}
                  {d.eliminato_da_nome && ` da ${d.eliminato_da_nome}`} · {d.dimensione ? dimensione(d.dimensione) + " · " : ""}
                  cancellazione definitiva tra {d.giorni_rimasti} giorni
                </div>
              </div>
              <button className="btn-secondary py-1 text-xs" disabled={inCorso} onClick={() => avvia(async () => onEsito(await ripristinaDocumento(d.id, clientId)))}>
                <RotateCcw size={13} /> Ripristina
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
