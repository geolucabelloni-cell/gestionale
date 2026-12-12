"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus, FileText, Ban, Check, Pencil, Trash2 } from "lucide-react";
import { inviaSenzaReset } from "@/lib/form";
import { annullaIncasso, eliminaPagamentoStorico, modificaPagamentoStorico, registraIncasso, salvaCompenso } from "@/app/(app)/clienti/pagamenti-actions";
import { euro, METODI_PAGAMENTO } from "@/lib/importi";
import { data as fmtData } from "@/lib/format";

export type PraticaPagamenti = { id: string; tipo: string; compenso: number | null; stato: string };
export type Incasso = {
  id: string;
  data: string;
  importo: number;
  metodo: string;
  descrizione: string | null;
  case_id: string | null;
  numero_ricevuta: number | null;
  anno: number;
  annullato: boolean;
  annullato_motivo: string | null;
  operatore: string | null;
};

/** Riepilogo di tutte le pratiche del cliente (in cima alla scheda «Pratiche»). */
export function TotaliPagamenti({ pratiche, incassi }: { pratiche: PraticaPagamenti[]; incassi: Incasso[] }) {
  const validi = incassi.filter((i) => !i.annullato);
  const concordato = pratiche.reduce((s, p) => s + (p.compenso ?? 0), 0);
  const incassato = validi.reduce((s, i) => s + i.importo, 0);
  const daIncassare = pratiche.reduce(
    (s, p) => s + Math.max(0, (p.compenso ?? 0) - validi.filter((i) => i.case_id === p.id).reduce((t, i) => t + i.importo, 0)),
    0,
  );
  if (!concordato && !incassato) return null;
  return (
    <div className="card flex flex-wrap gap-x-6 gap-y-1 px-4 py-2.5 text-sm">
      <span>
        Compensi concordati: <b>{euro(concordato)}</b>
      </span>
      <span>
        Incassato: <b className="text-green-700">{euro(incassato)}</b>
      </span>
      <span>
        Da incassare: <b className={daIncassare > 0 ? "text-red-600" : ""}>{euro(daIncassare)}</b>
      </span>
    </div>
  );
}

/** Pagamenti di una pratica, dentro la sua scheda: compenso, avanzamento, incassi e ricevute. */
export function PagamentiPratica({
  clientId,
  pratica,
  pratiche,
  incassi,
  puoAnnullare,
  oggi,
}: {
  clientId: string;
  pratica: PraticaPagamenti;
  pratiche: PraticaPagamenti[];
  incassi: Incasso[];
  puoAnnullare: boolean;
  oggi: string;
}) {
  const [form, setForm] = useState<string | null>(null);
  const propri = incassi.filter((i) => i.case_id === pratica.id);
  const incassato = propri.filter((i) => !i.annullato).reduce((s, i) => s + i.importo, 0);
  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <RigaPratica p={pratica} incassato={incassato} clientId={clientId} onIncassa={(importo) => setForm(importo)} />
      {form !== null && (
        <FormIncasso key={form} clientId={clientId} pratiche={pratiche} iniziale={{ case_id: pratica.id, importo: form }} oggi={oggi} onChiudi={() => setForm(null)} />
      )}
      {propri.length > 0 && <TabellaIncassi incassi={propri} clientId={clientId} puoAnnullare={puoAnnullare} />}
    </div>
  );
}

/** Incassi non collegati a nessuna pratica (es. importati da TeamSystem senza pratica). */
export function IncassiSenzaPratica({ clientId, pratiche, incassi, puoAnnullare, oggi }: { clientId: string; pratiche: PraticaPagamenti[]; incassi: Incasso[]; puoAnnullare: boolean; oggi: string }) {
  const [aperto, setAperto] = useState(false);
  const senza = incassi.filter((i) => !i.case_id);
  if (!senza.length && pratiche.length > 0) return null;
  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Incassi senza pratica</h3>
        <button className="btn-secondary py-1 text-sm" onClick={() => setAperto(true)}>
          <Plus size={15} /> Registra incasso
        </button>
      </div>
      {aperto && <FormIncasso clientId={clientId} pratiche={pratiche} iniziale={{ case_id: "", importo: "" }} oggi={oggi} onChiudi={() => setAperto(false)} />}
      {senza.length > 0 ? <TabellaIncassi incassi={senza} clientId={clientId} puoAnnullare={puoAnnullare} /> : <p className="text-sm text-slate-500">Nessun incasso.</p>}
    </section>
  );
}

function TabellaIncassi({ incassi, clientId, puoAnnullare }: { incassi: Incasso[]; clientId: string; puoAnnullare: boolean }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-lg border border-slate-100">
      <table className="w-full text-sm">
        <tbody className="divide-y divide-slate-100">
          {incassi.map((i) => (
            <RigaIncasso key={i.id} i={i} puoAnnullare={puoAnnullare} clientId={clientId} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RigaPratica({ p, incassato, clientId, onIncassa }: { p: PraticaPagamenti; incassato: number; clientId: string; onIncassa: (importo: string) => void }) {
  const [valore, setValore] = useState(p.compenso != null ? String(p.compenso).replace(".", ",") : "");
  const [msg, setMsg] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  const compenso = p.compenso ?? 0;
  const residuo = Math.max(0, compenso - incassato);
  const perc = compenso > 0 ? Math.min(100, Math.round((incassato / compenso) * 100)) : 0;
  const modificato = valore !== (p.compenso != null ? String(p.compenso).replace(".", ",") : "");

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-48 flex-1">
        <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Pagamenti</div>
        {compenso === 0 && <div className="text-xs text-slate-500">Indica il compenso concordato</div>}
        {compenso > 0 && (
          <div className="mt-1 flex items-center gap-2">
            <div className="h-2 w-32 overflow-hidden rounded-full bg-slate-200">
              <div className={`h-full ${residuo === 0 ? "bg-green-500" : "bg-brand-500"}`} style={{ width: `${perc}%` }} />
            </div>
            <span className="text-xs text-slate-500">
              {euro(incassato)} incassati {residuo > 0 ? `· mancano ${euro(residuo)}` : "· saldata"}
            </span>
          </div>
        )}
      </div>
      <form
        method="post"
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          avvia(async () => {
            const r = await salvaCompenso(p.id, valore, clientId);
            setMsg(r.errore ?? null);
          });
        }}
      >
        <label className="text-xs text-slate-500" htmlFor={`compenso-${p.id}`}>
          Compenso €
        </label>
        <input id={`compenso-${p.id}`} className="input w-28 py-1 text-right" inputMode="decimal" value={valore} onChange={(e) => setValore(e.target.value)} placeholder="0,00" />
        {modificato && (
          <button className="btn-secondary px-2 py-1" disabled={inCorso} aria-label="Salva compenso">
            <Check size={15} />
          </button>
        )}
      </form>
      <button className="btn-secondary py-1 text-sm" onClick={() => onIncassa("")}>
        <Plus size={15} /> Registra incasso
      </button>
      {residuo > 0 && (
        <button className="btn-ghost text-xs" onClick={() => onIncassa(String(residuo).replace(".", ","))}>
          Incassa il residuo
        </button>
      )}
      {msg && <p className="w-full text-xs text-red-600">{msg}</p>}
    </div>
  );
}

function FormIncasso({ clientId, pratiche, iniziale, oggi, onChiudi }: { clientId: string; pratiche: PraticaPagamenti[]; iniziale: { case_id: string; importo: string }; oggi: string; onChiudi: () => void }) {
  const [ricevuta, setRicevuta] = useState<{ id: string; testo: string } | null>(null);
  const [stato, azione, inCorso] = useActionState(async (prec: Awaited<ReturnType<typeof registraIncasso>>, fd: FormData) => {
    const r = await registraIncasso(prec, fd);
    if (r?.ok && r.id) setRicevuta({ id: r.id, testo: r.ok });
    return r;
  }, null);

  if (ricevuta)
    return (
      <div className="card flex flex-wrap items-center gap-3 border-green-200 bg-green-50 p-4">
        <Check className="text-green-700" size={20} />
        <span className="flex-1 text-sm text-green-800">{ricevuta.testo}</span>
        <a className="btn-primary" href={`/api/ricevute/${ricevuta.id}`} target="_blank">
          <FileText size={16} /> Apri la ricevuta
        </a>
        <button className="btn-ghost" onClick={onChiudi}>
          Chiudi
        </button>
      </div>
    );

  return (
    <form method="post" onSubmit={inviaSenzaReset(azione)} className="card grid gap-3 border-brand-200 p-4 sm:grid-cols-4">
      <h3 className="font-semibold sm:col-span-4">Registra incasso</h3>
      <input type="hidden" name="client_id" value={clientId} />
      <div>
        <label className="label" htmlFor="importo">
          Importo (€) *
        </label>
        <input id="importo" name="importo" required inputMode="decimal" defaultValue={iniziale.importo} placeholder="150,00" className="input" autoFocus />
      </div>
      <div>
        <label className="label" htmlFor="data-incasso">
          Data
        </label>
        <input id="data-incasso" type="date" name="data" defaultValue={oggi} max={oggi} className="input" />
      </div>
      <div>
        <label className="label" htmlFor="metodo">
          Modalità
        </label>
        <select id="metodo" name="metodo" defaultValue="contanti" className="input">
          {Object.entries(METODI_PAGAMENTO).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="case_id">
          Pratica
        </label>
        <select id="case_id" name="case_id" defaultValue={iniziale.case_id} className="input">
          <option value="">— nessuna —</option>
          {pratiche.map((p) => (
            <option key={p.id} value={p.id}>
              {p.tipo}
            </option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-4">
        <label className="label" htmlFor="descrizione">
          Causale (facoltativa)
        </label>
        <input id="descrizione" name="descrizione" placeholder="es. Acconto rinnovo permesso" className="input" />
      </div>
      {stato?.errore && <p className="text-sm text-red-600 sm:col-span-4">{stato.errore}</p>}
      <div className="flex justify-end gap-2 sm:col-span-4">
        <button type="button" className="btn-ghost" onClick={onChiudi}>
          Annulla
        </button>
        <button className="btn-primary" disabled={inCorso}>
          {inCorso ? "Registrazione…" : "Registra e prepara ricevuta"}
        </button>
      </div>
    </form>
  );
}

/** Correzione di un pagamento storico (importato dalle note di TeamSystem): importo, data, metodo, descrizione. */
function ModificaStorico({ i, clientId, onChiudi }: { i: Incasso; clientId: string; onChiudi: () => void }) {
  const [f, setF] = useState({ importo: String(i.importo).replace(".", ","), data: i.data, metodo: i.metodo, descrizione: i.descrizione ?? "" });
  const [errore, setErrore] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  return (
    <tr className="bg-amber-50/40">
      <td className="px-4 py-2">
        <input type="date" className="input py-1 text-xs" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} aria-label="Data" />
      </td>
      <td className="px-4 py-2">
        <input className="input w-24 py-1 text-right text-xs" value={f.importo} onChange={(e) => setF({ ...f, importo: e.target.value })} aria-label="Importo" />
      </td>
      <td className="px-4 py-2">
        <select className="input py-1 text-xs" value={f.metodo} onChange={(e) => setF({ ...f, metodo: e.target.value as Incasso["metodo"] })} aria-label="Metodo">
          {Object.entries(METODI_PAGAMENTO).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </td>
      <td className="px-4 py-2" colSpan={2}>
        <input className="input py-1 text-xs" value={f.descrizione} onChange={(e) => setF({ ...f, descrizione: e.target.value })} aria-label="Descrizione" />
        {errore && <div className="text-xs text-red-600">{errore}</div>}
      </td>
      <td className="px-4 py-2 text-right whitespace-nowrap">
        <button
          className="btn-primary px-2 py-1 text-xs"
          disabled={inCorso}
          onClick={() =>
            avvia(async () => {
              const r = await modificaPagamentoStorico(i.id, f, clientId);
              if (r.errore) setErrore(r.errore);
              else onChiudi();
            })
          }
        >
          Salva
        </button>
        <button className="btn-ghost px-2 py-1 text-xs" onClick={onChiudi}>
          Annulla
        </button>
      </td>
    </tr>
  );
}

function RigaIncasso({ i, puoAnnullare, clientId }: { i: Incasso; puoAnnullare: boolean; clientId: string }) {
  const [inCorso, avvia] = useTransition();
  const [errore, setErrore] = useState<string | null>(null);
  const [modifica, setModifica] = useState(false);
  const storico = i.numero_ricevuta === null;
  if (modifica) return <ModificaStorico i={i} clientId={clientId} onChiudi={() => setModifica(false)} />;
  return (
    <tr className={i.annullato ? "text-slate-400" : ""}>
      <td className="px-4 py-2 whitespace-nowrap">{fmtData(i.data)}</td>
      <td className={`px-4 py-2 text-right font-medium whitespace-nowrap ${i.annullato ? "line-through" : ""}`}>{euro(i.importo)}</td>
      <td className="px-4 py-2">{METODI_PAGAMENTO[i.metodo]}</td>
      <td className="px-4 py-2">
        {i.descrizione ?? ""}
        {i.annullato && <div className="text-xs text-red-600">Annullato: {i.annullato_motivo}</div>}
        {errore && <div className="text-xs text-red-600">{errore}</div>}
        {i.operatore && <div className="text-xs text-slate-400">{i.operatore}</div>}
      </td>
      <td className="px-4 py-2 whitespace-nowrap">
        {i.numero_ricevuta === null ? (
          <span className="text-xs text-slate-400" title="Pagamento storico importato da TeamSystem: nessuna ricevuta del gestionale">
            storico
          </span>
        ) : (
          <a className="inline-flex items-center gap-1 text-brand-700 hover:underline" href={`/api/ricevute/${i.id}`} target="_blank">
            <FileText size={14} /> n. {i.numero_ricevuta}/{i.anno}
          </a>
        )}
      </td>
      <td className="px-4 py-2 text-right">
        {puoAnnullare && storico && (
          <span className="inline-flex gap-2">
            <button className="text-slate-400 hover:text-brand-700" title="Correggi il pagamento storico" aria-label="Correggi il pagamento storico" onClick={() => setModifica(true)}>
              <Pencil size={15} />
            </button>
            <button
              className="text-slate-400 hover:text-red-600"
              disabled={inCorso}
              title="Elimina il pagamento storico"
              aria-label="Elimina il pagamento storico"
              onClick={() => {
                if (confirm("Eliminare questo pagamento storico (letto dalle note di TeamSystem)?"))
                  avvia(async () => setErrore((await eliminaPagamentoStorico(i.id, clientId)).errore ?? null));
              }}
            >
              <Trash2 size={15} />
            </button>
          </span>
        )}
        {puoAnnullare && !storico && !i.annullato && (
          <button
            className="text-slate-400 hover:text-red-600"
            disabled={inCorso}
            title="Annulla incasso"
            aria-label="Annulla incasso"
            onClick={() => {
              const motivo = prompt("Motivo dell'annullamento (es. importo errato, restituito al cliente)");
              if (motivo) avvia(async () => setErrore((await annullaIncasso(i.id, motivo, clientId)).errore ?? null));
            }}
          >
            <Ban size={15} />
          </button>
        )}
      </td>
    </tr>
  );
}
