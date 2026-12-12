"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mail, Search, X } from "lucide-react";
import { inviaSenzaReset } from "@/lib/form";
import { data as fmtData } from "@/lib/format";
import { cercaPecInviate, inviaNuovaPec, preparaDaPec } from "@/app/(app)/pec/actions";

type Trovata = Awaited<ReturnType<typeof cercaPecInviate>>[number];

/**
 * Nuova PEC dalla pratica. Si può partire da una PEC già inviata (anche per un altro cliente):
 * destinatario, oggetto e testo vengono copiati e i dati del vecchio cliente sostituiti con quelli di questo.
 */
export function ScriviPec({ clientId, caseId, documenti }: { clientId: string; caseId: string | null; documenti: { id: string; nome: string }[] }) {
  const [aperto, setAperto] = useState(false);
  const [q, setQ] = useState("");
  const [trovate, setTrovate] = useState<Trovata[]>([]);
  const [campi, setCampi] = useState({ destinatario: "", oggetto: "", testo: "" });
  const [avviso, setAvviso] = useState<string | null>(null);
  const [versione, setVersione] = useState(0); // per ricaricare i campi dopo «parti da»
  const [, avvia] = useTransition();
  const router = useRouter();
  const [stato, azione, inCorso] = useActionState(async (prec: { errore?: string; ok?: string } | null, fd: FormData) => {
    if (!confirm(`Inviare la PEC a ${fd.get("destinatario")}?`)) return prec;
    const r = await inviaNuovaPec(prec, fd);
    if (r?.ok) {
      setAperto(false);
      router.refresh();
    }
    return r;
  }, null);

  useEffect(() => {
    if (!aperto) return;
    const h = setTimeout(() => avvia(async () => setTrovate(await cercaPecInviate(q))), 250);
    return () => clearTimeout(h);
  }, [q, aperto]);

  const partiDa = (id: string) =>
    avvia(async () => {
      const r = await preparaDaPec(id, clientId);
      if ("errore" in r && r.errore) return setAvviso(r.errore);
      if (!("testo" in r) || r.testo === undefined) return;
      setCampi({ destinatario: r.destinatario ?? "", oggetto: r.oggetto ?? "", testo: r.testo });
      setVersione((v) => v + 1);
      setAvviso(
        (r.stessoCliente ? "PEC dello stesso cliente: copiata così com'è." : `Copiata e adattata a questo cliente (${r.sostituzioni} sostituzioni).`) +
          (r.daControllare.length ? ` Controlla: ${r.daControllare.join(", ")}.` : ""),
      );
    });

  if (!aperto)
    return (
      <button className="btn-primary" onClick={() => setAperto(true)}>
        <Mail size={16} /> Scrivi PEC
      </button>
    );

  return (
    <div className="card w-full space-y-3 border-brand-200 p-4">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">Nuova PEC</h4>
        <button className="text-slate-400 hover:text-slate-600" onClick={() => setAperto(false)} aria-label="Chiudi">
          <X size={18} />
        </button>
      </div>

      <div className="rounded-lg bg-slate-50 p-3 text-sm">
        <label className="label" htmlFor="cerca-pec">
          Parti da una PEC già inviata (facoltativo)
        </label>
        <div className="relative">
          <Search size={14} className="absolute top-3 left-3 text-slate-400" />
          <input
            id="cerca-pec"
            className="input pl-8"
            placeholder="Cerca per oggetto, testo o destinatario (es. sollecito audizione)"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <ul className="mt-2 max-h-48 divide-y divide-slate-100 overflow-auto rounded border border-slate-200 bg-white" aria-label="PEC inviate">
          {trovate.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">Nessuna PEC inviata trovata.</li>}
          {trovate.map((m) => (
            <li key={m.id}>
              <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-brand-50" onClick={() => partiDa(m.id)}>
                <div className="truncate font-medium">{m.oggetto}</div>
                <div className="truncate text-xs text-slate-500">
                  {fmtData(m.data)} · a {m.destinatario}
                  {m.cliente && ` · ${m.cliente}`}
                </div>
              </button>
            </li>
          ))}
        </ul>
        {avviso && <p className="mt-2 text-xs text-amber-800">{avviso}</p>}
      </div>

      <form key={versione} method="post" onSubmit={inviaSenzaReset(azione)} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="client_id" value={clientId} />
        <input type="hidden" name="case_id" value={caseId ?? ""} />
        <div>
          <label className="label">Destinatario (PEC) *</label>
          <input name="destinatario" type="email" required defaultValue={campi.destinatario} className="input" />
        </div>
        <div>
          <label className="label">Oggetto *</label>
          <input name="oggetto" required defaultValue={campi.oggetto} className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label">Testo *</label>
          <textarea name="testo" required rows={10} defaultValue={campi.testo} className="input font-mono text-xs" />
        </div>
        {documenti.length > 0 && (
          <fieldset className="sm:col-span-2">
            <legend className="label">Allegati (dai documenti della pratica)</legend>
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 sm:grid-cols-2">
              {documenti.map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="allegati" value={d.id} />
                  <span className="truncate">{d.nome}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex items-center justify-end gap-2 sm:col-span-2">
          {stato?.errore && <span className="text-sm text-red-600">{stato.errore}</span>}
          <button type="button" className="btn-ghost" onClick={() => setAperto(false)}>
            Annulla
          </button>
          <button className="btn-primary" disabled={inCorso}>
            {inCorso ? "Invio…" : "Invia PEC"}
          </button>
        </div>
      </form>
    </div>
  );
}
