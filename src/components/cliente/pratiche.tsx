"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { inviaSenzaReset } from "@/lib/form";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { eliminaPratica, salvaPratica } from "@/app/(app)/clienti/actions";
import { ControlloVersione } from "@/components/controllo-versione";
import { STATI_PRATICA, TIPI_PRATICA } from "@/lib/format";
import type { Database } from "@/lib/database.types";
import { PulsanteGeneraDocumento, type ModelloBreve } from "./genera-documento";

type Pratica = Database["public"]["Tables"]["cases"]["Row"];

const COLORI: Record<string, string> = {
  aperta: "bg-blue-50 text-blue-700",
  in_attesa_documenti: "bg-amber-50 text-amber-700",
  presentata: "bg-indigo-50 text-indigo-700",
  in_lavorazione: "bg-cyan-50 text-cyan-700",
  conclusa_positiva: "bg-green-50 text-green-700",
  conclusa_negativa: "bg-red-50 text-red-700",
  archiviata: "bg-slate-100 text-slate-500",
};

export const COLORI_STATO = COLORI;

/** Pulsanti di una pratica aperta: documento da modello, promemoria dei documenti mancanti, modifica, cestino. */
export function AzioniPratica({
  clientId,
  pratica,
  modelli,
  pratiche,
  mancanti,
}: {
  clientId: string;
  pratica: Pratica;
  modelli: ModelloBreve[];
  pratiche: { id: string; tipo: string }[];
  mancanti: boolean;
}) {
  const [modifica, setModifica] = useState(false);
  const [, avvia] = useTransition();
  const promemoria = modelli.find((m) => m.nome.toLowerCase().startsWith("promemoria documenti"));
  return (
    <div className="flex flex-wrap items-center gap-1">
      <PulsanteGeneraDocumento piccolo etichetta="Documento" clientId={clientId} modelli={modelli} pratiche={pratiche} praticaIniziale={pratica.id} />
      {promemoria && mancanti && (
        <a className="btn-ghost py-1 text-xs" target="_blank" href={`/api/modelli/${promemoria.id}/pdf?cliente=${clientId}&pratica=${pratica.id}`}>
          Stampa documenti mancanti
        </a>
      )}
      <button className="btn-ghost px-2" title="Modifica pratica" aria-label="Modifica pratica" onClick={() => setModifica(true)}>
        <Pencil size={15} />
      </button>
      <button
        className="btn-ghost px-2 text-red-600"
        title="Elimina pratica"
        onClick={() =>
          confirm("Spostare la pratica nel cestino?\nSi può ripristinare dalla pagina Cestino per 30 giorni.") &&
          avvia(async () => {
            const r = await eliminaPratica(pratica.id, clientId);
            if (r?.errore) alert(r.errore);
          })
        }
      >
        <Trash2 size={15} />
      </button>
      {modifica && (
        <Finestra onChiudi={() => setModifica(false)}>
          <FormPratica clientId={clientId} pratica={pratica} onChiudi={() => setModifica(false)} />
        </Finestra>
      )}
    </div>
  );
}

export function NuovaPratica({ clientId }: { clientId: string }) {
  const [aperta, setAperta] = useState(false);
  const router = useRouter();
  return (
    <>
      <button className="btn-primary" onClick={() => setAperta(true)}>
        <Plus size={16} /> Nuova pratica
      </button>
      {aperta && (
        <Finestra onChiudi={() => setAperta(false)}>
          <FormPratica
            clientId={clientId}
            pratica={null}
            onChiudi={(nuovaId) => {
              setAperta(false);
              // la pratica appena creata si apre subito
              if (nuovaId) router.push(`/clienti/${clientId}?tab=pratiche&pratica=${nuovaId}`);
            }}
          />
        </Finestra>
      )}
    </>
  );
}

function Finestra({ onChiudi, children }: { onChiudi: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4" onClick={onChiudi}>
      <div className="mt-16 w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

function FormPratica({ clientId, pratica, onChiudi }: { clientId: string; pratica: Pratica | null; onChiudi: (nuovaId?: string) => void }) {
  const [stato, azione, salvataggio] = useActionState(async (prec: Awaited<ReturnType<typeof salvaPratica>>, fd: FormData) => {
    const r = await salvaPratica(prec, fd);
    if (r?.ok) onChiudi(r.id);
    return r;
  }, null);
  return (
    <form method="post" onSubmit={inviaSenzaReset(azione)} className="card grid gap-3 border-brand-200 p-4 sm:grid-cols-2">
      <input type="hidden" name="client_id" value={clientId} />
      {pratica && <input type="hidden" name="id" value={pratica.id} />}
      <div>
        <label className="label">Tipo *</label>
        <input name="tipo" list="tipi-pratica" required defaultValue={pratica?.tipo ?? ""} className="input" />
        <datalist id="tipi-pratica">
          {TIPI_PRATICA.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <div>
        <label className="label">Stato</label>
        <select name="stato" defaultValue={pratica?.stato ?? "aperta"} className="input">
          {Object.entries(STATI_PRATICA).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Data apertura</label>
        <input type="date" name="data_apertura" defaultValue={pratica?.data_apertura ?? ""} className="input" />
      </div>
      <div>
        <label className="label">Prossima scadenza / appuntamento</label>
        <input type="date" name="prossima_scadenza" defaultValue={pratica?.prossima_scadenza ?? ""} className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label">Riferimento esterno (n. pratica Questura/Prefettura, RG…)</label>
        <input name="riferimento_esterno" defaultValue={pratica?.riferimento_esterno ?? ""} className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label">Descrizione</label>
        <textarea name="descrizione" rows={3} defaultValue={pratica?.descrizione ?? ""} className="input" />
      </div>
      {stato?.errore && <p className="text-sm text-red-600 sm:col-span-2">{stato.errore}</p>}
      <ControlloVersione versione={pratica?.updated_at} conflitto={stato?.conflitto} inAttesa={salvataggio} />
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" className="btn-ghost" onClick={() => onChiudi()}>
          Annulla
        </button>
        <button className="btn-primary" disabled={salvataggio}>
          Salva pratica
        </button>
      </div>
    </form>
  );
}
