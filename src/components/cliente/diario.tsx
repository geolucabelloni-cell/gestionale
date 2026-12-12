"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { inviaSenzaReset } from "@/lib/form";
import { MessageCircle, Sparkles, Trash2, CornerDownRight, ListTodo } from "lucide-react";
import { aggiungiNota, eliminaNota, spostaNota } from "@/app/(app)/clienti/actions";
import { aiSuggerisciDaNota } from "@/app/(app)/agente/actions";
import { Suggerimenti } from "@/components/agente/suggerimenti";
import type { AttivitaEstratte } from "@/lib/ai/claude";
import { data, dataLunga, ora } from "@/lib/format";

type Nota = {
  id: string;
  numero: number;
  data_visita: string;
  testo: string;
  origine: string;
  rettifica_di: string | null;
  created_at: string;
  autore: string | null;
};

export function Diario({
  clientId,
  note,
  puoEliminare,
  aiAttiva,
  caseId = null,
  nomePratica,
  pratiche = [],
}: {
  clientId: string;
  note: Nota[];
  puoEliminare: boolean;
  aiAttiva: boolean;
  /** pratica a cui appartiene questo diario (null = «Generale») */
  caseId?: string | null;
  nomePratica?: string;
  /** pratiche del cliente, per spostare una nota scritta nel posto sbagliato */
  pratiche?: { id: string; tipo: string }[];
}) {
  const [rettifica, setRettifica] = useState<Nota | null>(null);
  const [, avvia] = useTransition();
  const [suggerimenti, setSuggerimenti] = useState<AttivitaEstratte | null>(null);
  const [statoAi, setStatoAi] = useState<string | null>(null);
  const analizza = async (noteId: string) => {
    setSuggerimenti(null);
    setStatoAi("L'AI sta cercando attività e appuntamenti nella nota…");
    const r = await aiSuggerisciDaNota(noteId);
    if (r.errore) return setStatoAi(r.errore);
    const n = (r.suggerimenti?.attivita.length ?? 0) + (r.suggerimenti?.appuntamenti.length ?? 0);
    setStatoAi(n ? null : "Nessuna attività da aggiungere trovata nella nota.");
    if (n) setSuggerimenti(r.suggerimenti!);
  };
  const formRef = useRef<HTMLFormElement>(null);
  const [stato, azione, salvataggio] = useActionState(async (prec: Awaited<ReturnType<typeof aggiungiNota>>, fd: FormData) => {
    const r = await aggiungiNota(prec, fd);
    if (r?.ok) {
      formRef.current?.reset();
      setRettifica(null);
      // l'agente AI legge la nota appena scritta e propone attività/appuntamenti
      if (aiAttiva && r.id) void analizza(r.id);
    }
    return r;
  }, null);
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

  const perNumero = new Map(note.map((n) => [n.id, n.numero]));
  // le note importate mostrano la provenienza, non chi ha fatto l'importazione
  const autore = (n: Nota) => (n.origine === "sistema" ? "TeamSystem" : (n.autore ?? "Sistema"));

  // in ordine cronologico, come un registro: all'apertura si vede subito la fine (note recenti e «Nuova nota»)
  useEffect(() => {
    if (note.length > 3) formRef.current?.scrollIntoView({ block: "end" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const scriviRettifica = (n: Nota) => {
    setRettifica(n);
    formRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    formRef.current?.querySelector("textarea")?.focus();
  };

  return (
    <div className="space-y-4">
      {note.length === 0 && <p className="py-6 text-center text-slate-500">Nessuna nota: scrivi la prima qui sotto.</p>}

      {note.length > 0 && (
        <div className="card divide-y divide-slate-100 overflow-hidden">
          {note.map((n, i) => {
            // la data si ripete solo quando cambia giorno: si vedono a colpo d'occhio le visite
            const nuovoGiorno = i === 0 || note[i - 1].data_visita !== n.data_visita;
            return (
              <div
                key={n.id}
                className={`group grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 px-3 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4 sm:px-4 ${nuovoGiorno && i > 0 ? "border-t-2 border-t-slate-200" : ""}`}
              >
                <div className="text-xs leading-5 text-slate-500">
                  {nuovoGiorno && (
                    <div className="font-semibold text-slate-700" title={dataLunga(n.data_visita)}>
                      {data(n.data_visita)}
                    </div>
                  )}
                  <div className="truncate" title={`${autore(n)} – scritta il ${data(n.created_at.slice(0, 10))} alle ${ora(n.created_at)}`}>
                    {autore(n)}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                    <span className="badge bg-brand-50 text-brand-700">n. {n.numero}</span>
                    {n.origine === "whatsapp" && (
                      <span className="badge bg-green-50 text-green-700">
                        <MessageCircle size={11} className="mr-1" /> WhatsApp
                      </span>
                    )}
                    {n.origine === "ai" && (
                      <span className="badge bg-violet-50 text-violet-700">
                        <Sparkles size={11} className="mr-1" /> AI
                      </span>
                    )}
                    {n.origine === "sistema" && <span className="badge bg-slate-100 text-slate-600">Importata da TeamSystem</span>}
                    {n.rettifica_di && (
                      <span className="inline-flex items-center gap-1 text-amber-600">
                        <CornerDownRight size={12} /> rettifica la n. {perNumero.get(n.rettifica_di) ?? "?"}
                      </span>
                    )}
                    <span className="flex-1" />
                    <span className="flex items-center gap-2 opacity-60 group-hover:opacity-100">
                      {aiAttiva && (
                        <button
                          className="inline-flex items-center gap-0.5 hover:text-violet-600"
                          onClick={() => void analizza(n.id)}
                          title="Estrai attività e appuntamenti con l'AI"
                        >
                          <ListTodo size={13} /> Attività
                        </button>
                      )}
                      <button className="hover:text-brand-600" onClick={() => scriviRettifica(n)} title="Aggiungi una rettifica">
                        Rettifica
                      </button>
                      {pratiche.length > 0 && (
                        <select
                          className="max-w-28 rounded border-0 bg-transparent p-0 text-xs text-slate-400 hover:text-brand-600"
                          value=""
                          aria-label={`Sposta la nota n. ${n.numero}`}
                          title="Sposta la nota in un'altra pratica"
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v) avvia(() => void spostaNota(n.id, v === "generale" ? null : v, clientId));
                          }}
                        >
                          <option value="">Sposta…</option>
                          {pratiche
                            .filter((p) => p.id !== caseId)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.tipo}
                              </option>
                            ))}
                          {caseId && <option value="generale">Generale</option>}
                        </select>
                      )}
                      {puoEliminare && (
                        <button
                          className="hover:text-red-600"
                          title="Elimina nota"
                          aria-label={`Elimina nota n. ${n.numero}`}
                          onClick={() => confirm(`Eliminare la nota n. ${n.numero}?`) && avvia(() => void eliminaNota(n.id, clientId))}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm leading-relaxed whitespace-pre-wrap">{n.testo}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <form ref={formRef} method="post" onSubmit={inviaSenzaReset(azione)} className="card p-2.5">
        <input type="hidden" name="client_id" value={clientId} />
        {caseId && <input type="hidden" name="case_id" value={caseId} />}
        {rettifica && <input type="hidden" name="rettifica_di" value={rettifica.id} />}
        {rettifica && (
          <div className="mb-2 flex items-center justify-between px-1 text-sm">
            <span className="font-medium text-amber-700">Rettifica della nota n. {rettifica.numero}</span>
            <button type="button" className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setRettifica(null)}>
              Annulla rettifica
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-start gap-2">
          {/* una riga sola che si allarga mentre si scrive */}
          <textarea
            name="testo"
            rows={1}
            required
            aria-label="Nuova nota"
            className="input field-sizing-content max-h-80 min-h-10 min-w-60 flex-1 resize-none"
            placeholder={nomePratica ? `Nuova nota su «${nomePratica}»…` : "Nuova nota: cosa è successo oggi, documenti consegnati, prossimi passi…"}
          />
          <input
            id="data_visita"
            type="date"
            name="data_visita"
            defaultValue={oggi}
            max={oggi}
            aria-label="Data visita"
            title="Data visita"
            className="input w-auto"
          />
          <button className="btn-primary" disabled={salvataggio}>
            {salvataggio ? "Salvataggio…" : "Aggiungi"}
          </button>
        </div>
        {stato?.errore && <p className="mt-2 px-1 text-sm text-red-600">{stato.errore}</p>}
      </form>

      {statoAi && <p className="animate-pulse text-sm text-violet-700">{statoAi}</p>}
      {suggerimenti && (
        <Suggerimenti
          suggerimenti={suggerimenti}
          clientId={clientId}
          origine="ai"
          onFatto={(msg) => {
            setSuggerimenti(null);
            setStatoAi(msg || null);
          }}
        />
      )}
    </div>
  );
}
