"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Mail, Search, Sparkles, X } from "lucide-react";
import { inviaSenzaReset } from "@/lib/form";
import { data as fmtData } from "@/lib/format";
import {
  adattaConAi,
  cercaPecInviate,
  documentiPecCliente,
  inviaNuovaPec,
  modelloDaDocumento,
  modelloDaPdfCaricato,
  preparaDaPec,
} from "@/app/(app)/pec/actions";

type Trovata = Awaited<ReturnType<typeof cercaPecInviate>>[number];
type DocPec = Awaited<ReturnType<typeof documentiPecCliente>>[number];
type Fonte = "documenti" | "pdf" | "inviate";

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
  const [fonte, setFonte] = useState<Fonte>("documenti");
  const [docPec, setDocPec] = useState<DocPec[] | null>(null);
  const [filtroDoc, setFiltroDoc] = useState("");
  const [scelti, setScelti] = useState<string[]>([]); // allegati: restano scelti anche quando il testo viene ricaricato
  const [lettura, avvia] = useTransition();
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
    if (!aperto || fonte !== "inviate") return;
    const h = setTimeout(() => avvia(async () => setTrovate(await cercaPecInviate(q))), 250);
    return () => clearTimeout(h);
  }, [q, aperto, fonte]);
  useEffect(() => {
    if (aperto && docPec === null) avvia(async () => setDocPec(await documentiPecCliente(clientId)));
  }, [aperto, docPec, clientId]);

  const documentiVisibili = (docPec ?? []).filter((d) => {
    const parole = filtroDoc.toLowerCase().split(/\s+/).filter(Boolean);
    const testo = `${d.nome} ${d.cartella}`.toLowerCase().replace(/[_.-]+/g, " ");
    return parole.every((p) => testo.includes(p));
  });

  /** Riempie il modulo con il modello letto (documento, PDF o PEC inviata). */
  const usa = (r: { errore?: string; destinatario?: string; oggetto?: string; testo?: string; avviso?: string }) => {
    if (r.errore) return setAvviso(r.errore);
    setCampi({ destinatario: r.destinatario ?? "", oggetto: r.oggetto ?? "", testo: r.testo ?? "" });
    setVersione((v) => v + 1);
    setAvviso(r.avviso ?? null);
  };

  const partiDa = (id: string) =>
    avvia(async () => {
      const r = await preparaDaPec(id, clientId);
      if ("errore" in r && r.errore) return setAvviso(r.errore);
      if (!("testo" in r) || r.testo === undefined) return;
      usa({
        destinatario: r.destinatario,
        oggetto: r.oggetto,
        testo: r.testo,
        avviso:
          (r.stessoCliente ? "PEC dello stesso cliente: copiata così com'è." : `Copiata e adattata a questo cliente (${r.sostituzioni} sostituzioni).`) +
          (r.daControllare.length ? ` Controlla: ${r.daControllare.join(", ")}.` : ""),
      });
    });

  if (!aperto)
    return (
      <button
        className="btn-primary"
        onClick={() => {
          setDocPec(null);
          setAperto(true);
        }}
      >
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

      <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
        <div className="font-medium">Parti da una PEC già fatta (facoltativo)</div>
        <div className="flex flex-wrap gap-1" role="tablist">
          {(
            [
              ["documenti", "PEC salvate nella pratica"],
              ["pdf", "Carica un PDF"],
              ["inviate", "PEC inviate dal gestionale"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={fonte === id}
              className={`rounded-md px-3 py-1 text-xs ${fonte === id ? "bg-brand-600 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`}
              onClick={() => setFonte(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {fonte === "documenti" && (
          <>
            <input
              className="input"
              placeholder="Cerca per nome del file (es. richiesta appuntamento)"
              value={filtroDoc}
              onChange={(e) => setFiltroDoc(e.target.value)}
              aria-label="Cerca tra i documenti"
            />
            <ul className="max-h-56 divide-y divide-slate-100 overflow-auto rounded border border-slate-200 bg-white" aria-label="PEC salvate">
              {docPec === null && <li className="px-3 py-2 text-xs text-slate-500">Caricamento…</li>}
              {docPec !== null && documentiVisibili.length === 0 && (
                <li className="px-3 py-2 text-xs text-slate-500">Nessun PDF o PEC (.eml) nei documenti di questo cliente.</li>
              )}
              {documentiVisibili.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    className="w-full px-3 py-1.5 text-left hover:bg-brand-50"
                    disabled={lettura}
                    onClick={() => avvia(async () => usa(await modelloDaDocumento(d.id, clientId)))}
                  >
                    <div className="truncate font-medium">
                      {d.nome}
                      {d.tipo === "inviata" && <span className="ml-2 badge bg-green-50 text-green-700">PEC inviata</span>}
                      {d.tipo === "ricevuta" && <span className="ml-2 badge bg-slate-100 text-slate-500">ricevuta (invio non trovato)</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {fmtData(d.data)}
                      {d.cartella && ` · ${d.cartella}`}
                      {d.ricevute.length > 0 && ` · ricevute: ${d.ricevute.join(", ")}`}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {fonte === "pdf" && (
          <label className={`btn-secondary cursor-pointer ${lettura ? "pointer-events-none opacity-50" : ""}`}>
            <FileUp size={16} /> {lettura ? "Lettura del PDF…" : "Scegli il PDF dal computer"}
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              aria-label="PDF della PEC"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const fd = new FormData();
                fd.set("pdf", f);
                fd.set("client_id", clientId);
                avvia(async () => usa(await modelloDaPdfCaricato(fd)));
                e.target.value = "";
              }}
            />
          </label>
        )}
        {fonte === "inviate" && (
          <>
            <label className="sr-only" htmlFor="cerca-pec">
              Cerca tra le PEC inviate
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
          </>
        )}
        {lettura && fonte !== "pdf" && <p className="text-xs text-slate-500">Lettura…</p>}
        {avviso && <p className="text-xs text-amber-800">{avviso}</p>}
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
                  <input
                    type="checkbox"
                    name="allegati"
                    value={d.id}
                    checked={scelti.includes(d.id)}
                    onChange={(e) => setScelti((x) => (e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id)))}
                  />
                  <span className="truncate">{d.nome}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
          <button
            type="button"
            className="btn-secondary mr-auto"
            disabled={lettura}
            title="Cambia familiari, date, luoghi e numeri del vecchio cliente con quelli di questo cliente (dal diario e dai documenti)"
            onClick={(e) => {
              const f = new FormData(e.currentTarget.form!);
              const destinatario = String(f.get("destinatario") ?? "");
              avvia(async () => {
                const r = await adattaConAi(clientId, caseId, String(f.get("oggetto") ?? ""), String(f.get("testo") ?? ""));
                usa(r.errore ? r : { ...r, destinatario });
              });
            }}
          >
            <Sparkles size={16} /> {lettura ? "Adattamento…" : "Adatta con l'AI"}
          </button>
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
