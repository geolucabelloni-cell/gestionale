"use client";

import Link from "next/link";
import { useActionState, useOptimistic, useState, useTransition } from "react";
import { BookOpen, CalendarPlus, MessageCircle, Plus, Trash2, UserPlus, X } from "lucide-react";
import { FASI, CANALI, MOTIVI_PERSO, NOME_FASE, type Fase } from "@/lib/pipeline";
import { TIPI_PRATICA, data as formattaData, dataTraGiorni } from "@/lib/format";
import { formattaTelefono } from "@/lib/telefono";
import { inviaSenzaReset } from "@/lib/form";
import { ClientePicker, type ClienteScelto } from "@/components/cliente-picker";
import { ControlloVersione } from "@/components/controllo-versione";
import { FormAppuntamento } from "@/components/agenda/form-appuntamento";
import { eliminaScheda, salvaScheda, spostaScheda } from "./actions";

export type Scheda = {
  id: string;
  versione: string;
  fase: Fase;
  nome: string;
  cliente: ClienteScelto;
  nominativo: string | null;
  telefono: string | null;
  servizio: string | null;
  canale: string | null;
  prossimo_contatto: string | null;
  assegnato_a: string | null;
  assegnatoNome: string | null;
  valore: number | null;
  motivo_perso: string | null;
  note: string | null;
  origine: string;
  giorniNellaFase: number;
  semaforo: "rosso" | "giallo" | null;
};

type Operatore = { id: string; nome: string };
type Spostamento = { scheda: Scheda; fase: Fase };

export function Bacheca(p: { schede: Scheda[]; operatori: Operatore[]; sedi?: { id: string; nome: string }[]; oggi: string; solo: string; mese: { nuovi: number; consulenze: number; pratiche: number; persi: number } }) {
  const [schede, applica] = useOptimistic(p.schede, (stato: Scheda[], m: { id: string; fase: Fase }) => stato.map((s) => (s.id === m.id ? { ...s, fase: m.fase, giorniNellaFase: 0, semaforo: null } : s)));
  const [, avvia] = useTransition();
  const [aperta, setAperta] = useState<Scheda | "nuova" | null>(null);
  const [chiedi, setChiedi] = useState<Spostamento | null>(null);
  const [consulenza, setConsulenza] = useState<Scheda | null>(null);
  const [trascinata, setTrascinata] = useState<string | null>(null);
  const [sopra, setSopra] = useState<Fase | null>(null);
  const [regole, setRegole] = useState(false);
  const [avviso, setAvviso] = useState<string | null>(null);

  const esegui = (s: Scheda, fase: Fase, extra: { prossimo_contatto?: string; motivo_perso?: string } = {}) =>
    avvia(async () => {
      applica({ id: s.id, fase });
      const r = await spostaScheda(s.id, fase, extra);
      if (r.errore) setAvviso(r.errore);
    });

  /** Alcune colonne chiedono un dato in più prima di spostare la scheda. */
  const sposta = (s: Scheda, fase: Fase) => {
    if (s.fase === fase) return;
    setAvviso(null);
    if (fase === "da_richiamare" || fase === "perso") return setChiedi({ scheda: s, fase });
    if (fase === "consulenza_fissata") return setConsulenza(s);
    esegui(s, fase);
  };

  const inRitardo = schede.filter((s) => s.semaforo === "rosso").length;
  const conversione = p.mese.consulenze ? Math.round((p.mese.pratiche / p.mese.consulenze) * 100) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Pipeline contatti</h1>
          <p className="text-sm text-slate-500">Dal primo contatto alla pratica aperta. Da aprire ogni mattina con il team.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
            <Link href="/pipeline" className={`rounded-md px-3 py-1 ${p.solo === "tutte" ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600"}`}>
              Tutte
            </Link>
            <Link href="/pipeline?chi=mie" className={`rounded-md px-3 py-1 ${p.solo === "mie" ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600"}`}>
              Le mie
            </Link>
          </div>
          <button className="btn-secondary" onClick={() => setRegole(!regole)}>
            <BookOpen size={16} /> Regole
          </button>
          <button className="btn-primary" onClick={() => setAperta("nuova")}>
            <Plus size={16} /> Nuovo contatto
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-sm">
        <span className={`rounded-lg px-3 py-1.5 ${inRitardo ? "bg-red-50 font-medium text-red-700" : "bg-green-50 text-green-700"}`}>
          {inRitardo ? `${inRitardo} da gestire subito` : "Nessuna scheda in ritardo"}
        </span>
        <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-slate-700">
          Questo mese: {p.mese.nuovi} nuovi contatti · {p.mese.consulenze} consulenze fatte · {p.mese.pratiche} pratiche aperte · {p.mese.persi} persi
          {conversione !== null && ` · conversione ${conversione}%`}
        </span>
      </div>

      {regole && (
        <div className="card space-y-1.5 p-4 text-sm">
          <div className="font-medium">Regole per spostare le schede</div>
          {FASI.map((f) => (
            <div key={f.id}>
              <strong>{f.nome}:</strong> {f.regola}
            </div>
          ))}
          <div className="text-slate-500">Le schede in rosso vanno gestite per prime.</div>
        </div>
      )}

      {avviso && <p className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">{avviso}</p>}

      <div className="-mx-4 overflow-x-auto px-4 pb-2 lg:mx-0 lg:px-0">
        <div className="flex gap-3">
          {FASI.map((f) => {
            const colonna = schede.filter((s) => s.fase === f.id);
            return (
              <section
                key={f.id}
                aria-label={f.nome}
                className={`flex min-w-52 flex-1 basis-0 flex-col rounded-xl border border-t-4 bg-slate-50 ${f.colore} ${sopra === f.id ? "ring-2 ring-brand-300" : "border-slate-200"}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setSopra(f.id);
                }}
                onDragLeave={() => setSopra(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setSopra(null);
                  const s = schede.find((x) => x.id === (e.dataTransfer.getData("text/plain") || trascinata));
                  if (s) sposta(s, f.id);
                }}
              >
                <header className="flex items-center justify-between px-3 py-2">
                  <h2 className="text-sm font-semibold">{f.nome}</h2>
                  <span className="text-xs text-slate-500">
                    {colonna.length}
                    {f.chiusa && " · 30 gg"}
                  </span>
                </header>
                <div className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
                  {colonna.map((s) => (
                    <Carta key={s.id} s={s} oggi={p.oggi} onApri={() => setAperta(s)} onSposta={(fase) => sposta(s, fase)} onTrascina={setTrascinata} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {aperta && (
        <Dettaglio
          key={aperta === "nuova" ? "nuova" : aperta.id}
          s={aperta === "nuova" ? null : aperta}
          operatori={p.operatori}
          sedi={p.sedi}
          onChiudi={() => setAperta(null)}
          onConsulenza={(s) => {
            setAperta(null);
            setConsulenza(s);
          }}
        />
      )}
      {chiedi && (
        <ChiediDato
          sp={chiedi}
          onAnnulla={() => setChiedi(null)}
          onConferma={(extra) => {
            esegui(chiedi.scheda, chiedi.fase, extra);
            setChiedi(null);
          }}
        />
      )}
      {consulenza && (
        <FormAppuntamento
          iniziale={{
            data: p.oggi,
            ora: "09:00",
            durata: 30,
            tipo: "Consulenza",
            titolo: consulenza.servizio ?? "",
            operatore_id: consulenza.assegnato_a,
            cliente: consulenza.cliente,
            nominativo: consulenza.cliente ? null : consulenza.nominativo,
            telefono: consulenza.cliente ? null : consulenza.telefono,
          }}
          operatori={p.operatori}
          sedi={p.sedi}
          onChiudi={() => setConsulenza(null)}
        />
      )}
    </div>
  );
}

function Carta({ s, oggi, onApri, onSposta, onTrascina }: { s: Scheda; oggi: string; onApri: () => void; onSposta: (f: Fase) => void; onTrascina: (id: string | null) => void }) {
  const bordo = s.semaforo === "rosso" ? "border-red-300 bg-red-50" : s.semaforo === "giallo" ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white";
  let stato = s.giorniNellaFase === 0 ? "da oggi" : s.giorniNellaFase === 1 ? "da ieri" : `da ${s.giorniNellaFase} giorni`;
  if (s.fase === "da_richiamare") stato = !s.prossimo_contatto ? "senza data" : s.prossimo_contatto === oggi ? "richiamare oggi" : s.prossimo_contatto < oggi ? `richiamare dal ${formattaData(s.prossimo_contatto)}` : `richiamare il ${formattaData(s.prossimo_contatto)}`;
  if (s.fase === "perso" && s.motivo_perso) stato = s.motivo_perso;
  return (
    <article
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", s.id);
        onTrascina(s.id);
      }}
      onDragEnd={() => onTrascina(null)}
      className={`cursor-grab rounded-lg border p-2.5 text-sm shadow-sm ${bordo}`}
      aria-label={`Scheda ${s.nome}`}
    >
      <button className="block w-full text-left" onClick={onApri}>
        <div className="flex items-center gap-1.5 font-medium">
          {s.origine === "whatsapp" && <MessageCircle size={13} className="shrink-0 text-green-600" />}
          <span className="truncate">{s.nome}</span>
        </div>
        {s.servizio && <div className="truncate text-xs text-slate-600">{s.servizio}</div>}
        <div className={`mt-1 text-xs ${s.semaforo === "rosso" ? "font-medium text-red-700" : "text-slate-500"}`}>
          {stato}
          {s.assegnatoNome && ` · ${s.assegnatoNome.split(" ")[0]}`}
          {s.valore ? ` · ${s.valore.toLocaleString("it-IT")} €` : ""}
        </div>
      </button>
      <select className="mt-2 w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-600" value="" aria-label={`Sposta ${s.nome}`} onChange={(e) => e.target.value && onSposta(e.target.value as Fase)}>
        <option value="">Sposta in…</option>
        {FASI.filter((f) => f.id !== s.fase).map((f) => (
          <option key={f.id} value={f.id}>
            {f.nome}
          </option>
        ))}
      </select>
    </article>
  );
}

/** Per «Da richiamare» serve la data, per «Perso» il motivo. */
function ChiediDato({ sp, onAnnulla, onConferma }: { sp: Spostamento; onAnnulla: () => void; onConferma: (extra: { prossimo_contatto?: string; motivo_perso?: string }) => void }) {
  const [quando, setQuando] = useState(dataTraGiorni(1));
  const [motivo, setMotivo] = useState(MOTIVI_PERSO[0]);
  const [dettaglio, setDettaglio] = useState("");
  const richiamo = sp.fase === "da_richiamare";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4" onClick={onAnnulla}>
      <div className="card mt-24 w-full max-w-sm space-y-3 p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={NOME_FASE[sp.fase]}>
        <h2 className="font-semibold">
          {sp.scheda.nome} → {NOME_FASE[sp.fase]}
        </h2>
        {richiamo ? (
          <>
            <label className="label">Quando richiamare?</label>
            <div className="flex flex-wrap gap-1.5">
              {[
                ["Domani", 1],
                ["Tra 3 giorni", 3],
                ["Tra una settimana", 7],
                ["Tra 10 giorni", 10],
              ].map(([n, g]) => (
                <button key={n} type="button" className={`btn-secondary px-2 py-1 text-xs ${quando === dataTraGiorni(g as number) ? "border-brand-400 bg-brand-50" : ""}`} onClick={() => setQuando(dataTraGiorni(g as number))}>
                  {n}
                </button>
              ))}
            </div>
            <input type="date" name="quando" className="input" value={quando} onChange={(e) => setQuando(e.target.value)} />
          </>
        ) : (
          <>
            <label className="label">Motivo</label>
            <select className="input" name="motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              {MOTIVI_PERSO.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <input className="input" placeholder="Dettaglio (facoltativo)" value={dettaglio} onChange={(e) => setDettaglio(e.target.value)} />
          </>
        )}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onAnnulla}>
            Annulla
          </button>
          <button
            className="btn-primary"
            disabled={richiamo && !quando}
            onClick={() => onConferma(richiamo ? { prossimo_contatto: quando } : { motivo_perso: dettaglio.trim() ? `${motivo}: ${dettaglio.trim()}` : motivo })}
          >
            Conferma
          </button>
        </div>
      </div>
    </div>
  );
}

function Dettaglio({ s, operatori, sedi, onChiudi, onConsulenza }: { s: Scheda | null; operatori: Operatore[]; sedi?: { id: string; nome: string }[]; onChiudi: () => void; onConsulenza: (s: Scheda) => void }) {
  const [cliente, setCliente] = useState<ClienteScelto>(s?.cliente ?? null);
  const [inCorso, avvia] = useTransition();
  const [stato, azione, salvataggio] = useActionState(async (prec: Awaited<ReturnType<typeof salvaScheda>>, fd: FormData) => {
    const r = await salvaScheda(prec, fd);
    if (r?.ok) onChiudi();
    return r;
  }, null);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4" onClick={onChiudi}>
      <form method="post" onSubmit={inviaSenzaReset(azione)} className="card mt-10 w-full max-w-xl space-y-3 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{s ? s.nome : "Nuovo contatto"}</h2>
          <button type="button" onClick={onChiudi} className="text-slate-400 hover:text-slate-600" aria-label="Chiudi">
            <X size={20} />
          </button>
        </div>
        {s && <input type="hidden" name="id" value={s.id} />}
        {s && (
          <p className="text-xs text-slate-500">
            {NOME_FASE[s.fase]} {s.giorniNellaFase === 0 ? "da oggi" : `da ${s.giorniNellaFase} giorni`}
            {s.origine === "whatsapp" && " · arrivato da WhatsApp"}
          </p>
        )}

        {!s && sedi && sedi.length > 1 && !cliente && (
          <div>
            <label className="label">Sede</label>
            <select name="office_id" className="input">
              {sedi.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nome}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="label">Cliente già in archivio</label>
          <ClientePicker name="client_id" iniziale={cliente} onChange={setCliente} />
        </div>
        {!cliente && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Nome e cognome</label>
              <input name="nominativo" defaultValue={s?.nominativo ?? ""} className="input" />
            </div>
            <div>
              <label className="label">Telefono</label>
              <input name="telefono" defaultValue={s?.telefono ? formattaTelefono(s.telefono) : ""} className="input" />
            </div>
          </div>
        )}
        {cliente && <input type="hidden" name="telefono" value={s?.telefono ?? ""} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Cosa chiede</label>
            <input name="servizio" list="servizi-pipeline" defaultValue={s?.servizio ?? ""} className="input" placeholder="es. Ricongiungimento familiare" />
            <datalist id="servizi-pipeline">
              {TIPI_PRATICA.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="label">Come ci ha conosciuto</label>
            <select name="canale" defaultValue={s?.canale ?? ""} className="input">
              <option value="">—</option>
              {CANALI.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Seguito da</label>
            <select name="assegnato_a" defaultValue={s?.assegnato_a ?? ""} className="input">
              <option value="">{s ? "Nessuno" : "Io"}</option>
              {operatori.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nome}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Valore stimato (€)</label>
            <input name="valore" inputMode="decimal" defaultValue={s?.valore ?? ""} className="input" />
          </div>
          {(!s || s.fase === "da_richiamare") && (
            <div>
              <label className="label">Da richiamare il</label>
              <input type="date" name="prossimo_contatto" defaultValue={s?.prossimo_contatto ?? ""} className="input" />
            </div>
          )}
          {!s && (
            <div>
              <label className="label">Colonna</label>
              <select name="fase" defaultValue="nuovo" className="input">
                <option value="nuovo">Nuovo contatto</option>
                <option value="da_richiamare">Da richiamare</option>
              </select>
            </div>
          )}
        </div>
        {s && s.fase !== "da_richiamare" && <input type="hidden" name="prossimo_contatto" value={s.prossimo_contatto ?? ""} />}
        <div>
          <label className="label">Note</label>
          <textarea name="note" rows={3} defaultValue={s?.note ?? ""} className="input" />
        </div>

        {stato?.errore && <p className="text-sm text-red-600">{stato.errore}</p>}
        <ControlloVersione versione={s?.versione} conflitto={stato?.conflitto} inAttesa={salvataggio} />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap gap-2">
            {s && (
              <button type="button" className="btn-secondary" onClick={() => onConsulenza({ ...s, cliente })}>
                <CalendarPlus size={15} /> Fissa consulenza
              </button>
            )}
            {s && cliente && (
              <Link className="btn-secondary" href={`/clienti/${cliente.id}?tab=pratiche`}>
                Apri pratica
              </Link>
            )}
            {s && !cliente && (
              <Link className="btn-secondary" href={`/clienti/nuovo?${new URLSearchParams({ ...(s.telefono ? { telefono: s.telefono } : {}), ...(s.nominativo ? { nome: s.nominativo } : {}) })}`}>
                <UserPlus size={15} /> Crea scheda cliente
              </Link>
            )}
            {s && (
              <button
                type="button"
                className="btn-ghost text-red-600"
                title="Elimina scheda"
                disabled={inCorso}
                onClick={() =>
                  confirm("Eliminare la scheda? Se il contatto non è andato a buon fine, meglio spostarla in «Perso» con il motivo.") &&
                  avvia(async () => {
                    await eliminaScheda(s.id);
                    onChiudi();
                  })
                }
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onChiudi}>
              Annulla
            </button>
            <button className="btn-primary" disabled={salvataggio}>
              {salvataggio ? "Salvataggio…" : "Salva"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
