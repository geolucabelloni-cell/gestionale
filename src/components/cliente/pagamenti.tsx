"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus, FileText, Ban, Check } from "lucide-react";
import { inviaSenzaReset } from "@/lib/form";
import { annullaIncasso, registraIncasso, salvaCompenso } from "@/app/(app)/clienti/pagamenti-actions";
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
  numero_ricevuta: number;
  anno: number;
  annullato: boolean;
  annullato_motivo: string | null;
  operatore: string | null;
};

export function Pagamenti({ clientId, pratiche, incassi, puoAnnullare, oggi }: { clientId: string; pratiche: PraticaPagamenti[]; incassi: Incasso[]; puoAnnullare: boolean; oggi: string }) {
  const [form, setForm] = useState<{ case_id: string; importo: string } | null>(null);
  const validi = incassi.filter((i) => !i.annullato);
  const incassatoPer = (caseId: string | null) => validi.filter((i) => i.case_id === caseId).reduce((s, i) => s + i.importo, 0);
  const concordato = pratiche.reduce((s, p) => s + (p.compenso ?? 0), 0);
  const incassato = validi.reduce((s, i) => s + i.importo, 0);
  const daIncassare = pratiche.reduce((s, p) => s + Math.max(0, (p.compenso ?? 0) - incassatoPer(p.id)), 0);
  const nomePratica = new Map(pratiche.map((p) => [p.id, p.tipo]));
  const senzaPratica = incassatoPer(null);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Totale etichetta="Compensi concordati" valore={concordato} />
        <Totale etichetta="Incassato" valore={incassato} colore="text-green-700" />
        <Totale etichetta="Da incassare" valore={daIncassare} colore={daIncassare > 0 ? "text-red-600" : "text-slate-800"} />
      </div>

      <section className="card divide-y divide-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="font-semibold">Compenso per pratica</h2>
          <button className="btn-primary" onClick={() => setForm({ case_id: "", importo: "" })}>
            <Plus size={16} /> Registra incasso
          </button>
        </div>
        {pratiche.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">Nessuna pratica: crea una pratica per indicare il compenso concordato.</p>}
        {pratiche.map((p) => (
          <RigaPratica key={p.id} p={p} incassato={incassatoPer(p.id)} clientId={clientId} onIncassa={(importo) => setForm({ case_id: p.id, importo })} />
        ))}
        {senzaPratica > 0 && (
          <div className="flex items-center justify-between px-4 py-3 text-sm">
            <span className="text-slate-600">Incassi non legati a una pratica</span>
            <span className="font-medium">{euro(senzaPratica)}</span>
          </div>
        )}
      </section>

      {form && <FormIncasso key={`${form.case_id}-${form.importo}`} clientId={clientId} pratiche={pratiche} iniziale={form} oggi={oggi} onChiudi={() => setForm(null)} />}

      <section className="card">
        <h2 className="border-b border-slate-100 px-4 py-3 font-semibold">Incassi</h2>
        {incassi.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-500">Nessun incasso registrato.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Data</th>
                  <th className="px-4 py-2 text-right">Importo</th>
                  <th className="px-4 py-2">Modalità</th>
                  <th className="px-4 py-2">Per</th>
                  <th className="px-4 py-2">Ricevuta</th>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {incassi.map((i) => (
                  <RigaIncasso key={i.id} i={i} pratica={i.case_id ? (nomePratica.get(i.case_id) ?? "—") : "—"} puoAnnullare={puoAnnullare} clientId={clientId} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-xs text-slate-500">Le ricevute sono documenti interni non validi ai fini fiscali. Gli incassi non si cancellano: il titolare può annullarli indicando il motivo.</p>
    </div>
  );
}

function Totale({ etichetta, valore, colore = "text-slate-800" }: { etichetta: string; valore: number; colore?: string }) {
  return (
    <div className="card p-4">
      <div className="label">{etichetta}</div>
      <div className={`text-2xl font-semibold ${colore}`}>{euro(valore)}</div>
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
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-48 flex-1">
        <div className="font-medium">{p.tipo}</div>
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

function RigaIncasso({ i, pratica, puoAnnullare, clientId }: { i: Incasso; pratica: string; puoAnnullare: boolean; clientId: string }) {
  const [inCorso, avvia] = useTransition();
  const [errore, setErrore] = useState<string | null>(null);
  return (
    <tr className={i.annullato ? "text-slate-400" : ""}>
      <td className="px-4 py-2 whitespace-nowrap">{fmtData(i.data)}</td>
      <td className={`px-4 py-2 text-right font-medium whitespace-nowrap ${i.annullato ? "line-through" : ""}`}>{euro(i.importo)}</td>
      <td className="px-4 py-2">{METODI_PAGAMENTO[i.metodo]}</td>
      <td className="px-4 py-2">
        {pratica}
        {i.descrizione && <div className="text-xs text-slate-500">{i.descrizione}</div>}
        {i.annullato && <div className="text-xs text-red-600">Annullato: {i.annullato_motivo}</div>}
        {errore && <div className="text-xs text-red-600">{errore}</div>}
        <div className="text-xs text-slate-400">{i.operatore}</div>
      </td>
      <td className="px-4 py-2 whitespace-nowrap">
        <a className="inline-flex items-center gap-1 text-brand-700 hover:underline" href={`/api/ricevute/${i.id}`} target="_blank">
          <FileText size={14} /> n. {i.numero_ricevuta}/{i.anno}
        </a>
      </td>
      <td className="px-4 py-2 text-right">
        {puoAnnullare && !i.annullato && (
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
