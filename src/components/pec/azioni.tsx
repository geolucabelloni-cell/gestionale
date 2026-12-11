"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Send, Clock, Pause, Play, Plus, Pencil, X } from "lucide-react";
import { inviaSenzaReset } from "@/lib/form";
import { ClientePicker, type ClienteScelto } from "@/components/cliente-picker";
import { STATI_PRATICA } from "@/lib/format";
import {
  assegnaPec,
  attivaSollecito,
  controllaOra,
  riprovaAbbinamento,
  ignoraPec,
  inviaSollecitoOra,
  praticheCliente,
  provaCasellaPec,
  rimandaSollecito,
  salvaCasellaPec,
  salvaSollecito,
  spostaCasellaPec,
} from "@/app/(app)/pec/actions";

type Esito = { errore?: string; ok?: string } | null;

function Messaggio({ esito }: { esito: Esito }) {
  if (!esito) return null;
  return esito.errore ? <p className="text-sm text-red-600">{esito.errore}</p> : <p className="text-sm text-green-700">{esito.ok}</p>;
}

/** Esegue un'azione al clic e mostra l'esito accanto al pulsante. */
function useAzione() {
  const [esito, setEsito] = useState<Esito>(null);
  const [inCorso, avvia] = useTransition();
  const router = useRouter();
  const esegui = (f: () => Promise<Esito>, conferma?: string) => {
    if (conferma && !confirm(conferma)) return;
    avvia(async () => {
      setEsito(await f());
      router.refresh();
    });
  };
  return { esito, inCorso, esegui };
}

export function ControllaOra() {
  const { esito, inCorso, esegui } = useAzione();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Messaggio esito={esito} />
      <button className="btn-primary" disabled={inCorso} onClick={() => esegui(controllaOra)}>
        <RefreshCw size={16} className={inCorso ? "animate-spin" : ""} /> {inCorso ? "Controllo in corso…" : "Controlla ora"}
      </button>
    </div>
  );
}

/** Resta sulla pagina anche quando non ci sono più PEC da smistare, così l'esito dell'ultimo giro rimane visibile. */
export function RiprovaAbbinamento({ ciSonoPec }: { ciSonoPec: boolean }) {
  const { esito, inCorso, esegui } = useAzione();
  if (!ciSonoPec && !esito) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {ciSonoPec && (
        <button className="btn-secondary" disabled={inCorso} onClick={() => esegui(riprovaAbbinamento)}>
          <RefreshCw size={16} className={inCorso ? "animate-spin" : ""} /> {inCorso ? "Abbinamento in corso…" : "Riprova l'abbinamento automatico"}
        </button>
      )}
      <Messaggio esito={esito} />
    </div>
  );
}

type PraticaBreve = { id: string; tipo: string; stato: string };

/** Assegna una PEC in arrivo a cliente e pratica (o la ignora). */
export function SmistaPec({ pecId, suggerito }: { pecId: string; suggerito?: ClienteScelto }) {
  const [cliente, setCliente] = useState<ClienteScelto>(suggerito ?? null);
  const [pratiche, setPratiche] = useState<PraticaBreve[] | null>(null);
  const [pratica, setPratica] = useState("");
  const { esito, inCorso, esegui } = useAzione();
  const [, carica] = useTransition();
  const scegli = (c: ClienteScelto) => {
    setCliente(c);
    setPratiche(null);
    setPratica("");
    if (c) carica(async () => setPratiche(await praticheCliente(c.id)));
  };
  const suggeritoId = suggerito?.id;
  useEffect(() => {
    if (suggeritoId) carica(async () => setPratiche(await praticheCliente(suggeritoId)));
  }, [suggeritoId]);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-64">
        <ClientePicker name="cliente" iniziale={suggerito} onChange={scegli} />
      </div>
      {cliente && (
        <select className="input w-56" value={pratica} onChange={(e) => setPratica(e.target.value)} aria-label="Pratica">
          <option value="">Senza pratica (Generale)</option>
          {(pratiche ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.tipo} ({STATI_PRATICA[p.stato] ?? p.stato})
            </option>
          ))}
        </select>
      )}
      <button className="btn-primary" disabled={!cliente || inCorso} onClick={() => cliente && esegui(() => assegnaPec(pecId, cliente.id, pratica || null))}>
        Assegna
      </button>
      <button
        className="btn-ghost"
        disabled={inCorso}
        onClick={() => esegui(() => ignoraPec(pecId), "Ignorare questa PEC? Resterà nell'elenco «Arrivate» senza cliente.")}
      >
        Ignora
      </button>
      <Messaggio esito={esito} />
    </div>
  );
}

/** Pulsanti di un sollecito: invia ora, rimanda, interrompi/riattiva. */
export function AzioniSollecito({ id, attivo, destinatario }: { id: string; attivo: boolean; destinatario: string }) {
  const { esito, inCorso, esegui } = useAzione();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {attivo ? (
        <>
          <button
            className="btn-primary px-2.5 py-1 text-xs"
            disabled={inCorso}
            onClick={() => esegui(() => inviaSollecitoOra(id), `Inviare ora il sollecito via PEC a ${destinatario}?`)}
          >
            <Send size={14} /> Invia ora
          </button>
          <button
            className="btn-ghost px-2.5 py-1 text-xs"
            disabled={inCorso}
            onClick={() => esegui(() => rimandaSollecito(id, 7))}
            title="Sposta il prossimo invio di una settimana"
          >
            <Clock size={14} /> Rimanda 7 gg
          </button>
          <button
            className="btn-ghost px-2.5 py-1 text-xs"
            disabled={inCorso}
            onClick={() => esegui(() => attivaSollecito(id, false), "Interrompere i solleciti?")}
          >
            <Pause size={14} /> Interrompi
          </button>
        </>
      ) : (
        <button className="btn-ghost px-2.5 py-1 text-xs" disabled={inCorso} onClick={() => esegui(() => attivaSollecito(id, true))}>
          <Play size={14} /> Riattiva
        </button>
      )}
      <Messaggio esito={esito} />
    </div>
  );
}

export type SollecitoModifica = {
  id?: string;
  destinatario: string;
  oggetto: string;
  testo: string;
  allegati: string[];
  intervallo_giorni: number;
  prossimo_invio?: string;
  modalita: string;
};

/** Nuovo sollecito (precompilato dall'ultima PEC inviata) o modifica di uno esistente. */
export function FormSollecito({
  clientId,
  caseId,
  iniziale,
  documenti,
  etichetta,
}: {
  clientId: string;
  caseId: string | null;
  iniziale: SollecitoModifica;
  documenti: { id: string; nome: string }[];
  etichetta?: "nuovo" | "modifica";
}) {
  const [aperto, setAperto] = useState(false);
  const router = useRouter();
  const [stato, azione, inCorso] = useActionState(async (prec: Esito, fd: FormData) => {
    const r = await salvaSollecito(prec, fd);
    if (r?.ok) {
      setAperto(false);
      router.refresh();
    }
    return r;
  }, null);
  if (!aperto)
    return etichetta === "modifica" ? (
      <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setAperto(true)}>
        <Pencil size={14} /> Modifica
      </button>
    ) : (
      <button className="btn-secondary" onClick={() => setAperto(true)}>
        <Plus size={16} /> Nuovo sollecito PEC
      </button>
    );
  return (
    <form method="post" onSubmit={inviaSenzaReset(azione)} className="card grid w-full gap-3 border-brand-200 p-4 sm:grid-cols-2">
      <input type="hidden" name="client_id" value={clientId} />
      <input type="hidden" name="case_id" value={caseId ?? ""} />
      {iniziale.id && <input type="hidden" name="id" value={iniziale.id} />}
      <div className="flex items-center justify-between sm:col-span-2">
        <h4 className="font-semibold">{iniziale.id ? "Modifica sollecito" : "Nuovo sollecito periodico via PEC"}</h4>
        <button type="button" className="text-slate-400 hover:text-slate-600" onClick={() => setAperto(false)} aria-label="Chiudi">
          <X size={18} />
        </button>
      </div>
      <div>
        <label className="label">Destinatario (PEC) *</label>
        <input
          name="destinatario"
          type="email"
          required
          defaultValue={iniziale.destinatario}
          className="input"
          placeholder="immigrazione.pref_xx@pec.interno.it"
        />
      </div>
      <div>
        <label className="label">Oggetto *</label>
        <input name="oggetto" required defaultValue={iniziale.oggetto} className="input" />
      </div>
      <div className="sm:col-span-2">
        <label className="label">Testo *</label>
        <textarea name="testo" required rows={8} defaultValue={iniziale.testo} className="input font-mono text-xs" />
      </div>
      {documenti.length > 0 && (
        <fieldset className="sm:col-span-2">
          <legend className="label">Allegati (dai documenti della pratica)</legend>
          <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 sm:grid-cols-2">
            {documenti.map((d) => (
              <label key={d.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="allegati" value={d.id} defaultChecked={iniziale.allegati.includes(d.id)} />
                <span className="truncate">{d.nome}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div>
        <label className="label">Ripeti ogni (giorni)</label>
        <input name="intervallo_giorni" type="number" min={1} max={365} defaultValue={iniziale.intervallo_giorni} className="input" />
      </div>
      <div>
        <label className="label">Prossimo invio</label>
        <input name="prossimo_invio" type="date" defaultValue={iniziale.prossimo_invio ?? ""} className="input" />
        <p className="mt-1 text-xs text-slate-500">Vuoto = tra «ripeti ogni» giorni da oggi.</p>
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="label">Invio</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="modalita" value="conferma" defaultChecked={iniziale.modalita !== "automatico"} />
          Con conferma: alla scadenza compare in «PEC → Solleciti» e parte solo quando premi «Invia»
        </label>
        <label className="mt-1 flex items-center gap-2 text-sm">
          <input type="radio" name="modalita" value="automatico" defaultChecked={iniziale.modalita === "automatico"} />
          Automatico: parte da solo alla scadenza (giorni lavorativi, 8–19)
        </label>
        <p className="mt-1 text-xs text-slate-500">In entrambi i casi si ferma da solo quando arriva una PEC di risposta per questa pratica.</p>
      </fieldset>
      <div className="flex items-center justify-end gap-2 sm:col-span-2">
        <Messaggio esito={stato} />
        <button type="button" className="btn-ghost" onClick={() => setAperto(false)}>
          Annulla
        </button>
        <button className="btn-primary" disabled={inCorso}>
          {iniziale.id ? "Salva" : "Programma sollecito"}
        </button>
      </div>
    </form>
  );
}

/** Impostazioni sede: casella PEC. La password non viene mai rimandata al browser. */
export function ImpostazioniPec({
  officeId,
  sede,
  passwordSalvata,
  oggi,
  serverPredefiniti,
  altreSedi = [],
}: {
  officeId: string;
  sede: {
    pec_indirizzo: string | null;
    pec_imap_host: string | null;
    pec_smtp_host: string | null;
    pec_leggi_dal: string | null;
    pec_ultimo_controllo: string | null;
    pec_errore: string | null;
  };
  passwordSalvata: boolean;
  oggi: string;
  serverPredefiniti: { imap: string; smtp: string };
  altreSedi?: { id: string; nome: string }[];
}) {
  const router = useRouter();
  const [stato, azione, inCorso] = useActionState(async (prec: Esito, fd: FormData) => {
    const r = await salvaCasellaPec(prec, fd);
    router.refresh();
    return r;
  }, null);
  const prova = useAzione();
  const sposta = useAzione();
  const [destinazione, setDestinazione] = useState("");
  return (
    <form method="post" onSubmit={inviaSenzaReset(azione)} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="office_id" value={officeId} />
      <div>
        <label className="label">Indirizzo PEC della sede</label>
        <input name="pec_indirizzo" type="email" defaultValue={sede.pec_indirizzo ?? ""} className="input" placeholder="nome@legalmail.it" autoComplete="off" />
      </div>
      <div>
        <label className="label">Password della casella</label>
        <input
          name="pec_password"
          type="password"
          className="input"
          autoComplete="new-password"
          placeholder={passwordSalvata ? "•••••••• (salvata: lascia vuoto per non cambiarla)" : "password di Legalmail"}
        />
      </div>
      <div>
        <label className="label">Leggi le PEC dal</label>
        <input name="pec_leggi_dal" type="date" defaultValue={sede.pec_leggi_dal ?? oggi} className="input" />
        <p className="mt-1 text-xs text-slate-500">I messaggi più vecchi restano solo su Legalmail.</p>
      </div>
      <details className="sm:col-span-2">
        <summary className="cursor-pointer text-sm text-slate-500">Server (solo se non usi Legalmail)</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Server IMAP (lettura)</label>
            <input name="pec_imap_host" defaultValue={sede.pec_imap_host ?? ""} className="input" placeholder={serverPredefiniti.imap} />
          </div>
          <div>
            <label className="label">Server SMTP (invio)</label>
            <input name="pec_smtp_host" defaultValue={sede.pec_smtp_host ?? ""} className="input" placeholder={serverPredefiniti.smtp} />
          </div>
        </div>
      </details>
      <div className="text-sm sm:col-span-2">
        {sede.pec_errore ? (
          <p className="text-red-600">Ultimo controllo non riuscito: {sede.pec_errore}</p>
        ) : sede.pec_ultimo_controllo ? (
          <p className="text-slate-500">Ultimo controllo: {new Date(sede.pec_ultimo_controllo).toLocaleString("it-IT", { timeZone: "Europe/Rome" })}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
        <Messaggio esito={stato ?? prova.esito} />
        {sede.pec_indirizzo && passwordSalvata && (
          <button type="button" className="btn-ghost" disabled={prova.inCorso} onClick={() => prova.esegui(() => provaCasellaPec(officeId))}>
            {prova.inCorso ? "Prova in corso…" : "Prova collegamento"}
          </button>
        )}
        <button className="btn-primary" disabled={inCorso}>
          Salva casella PEC
        </button>
      </div>
      {/* resta visibile dopo lo spostamento, per mostrarne l'esito */}
      {(sede.pec_indirizzo || sposta.esito) && altreSedi.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 sm:col-span-2">
          <div>
            <label className="label" htmlFor="sposta-pec">
              Sposta la casella in un&apos;altra sede (con le PEC non ancora assegnate)
            </label>
            <select id="sposta-pec" className="input" value={destinazione} onChange={(e) => setDestinazione(e.target.value)} disabled={sposta.inCorso}>
              <option value="">Scegli la sede…</option>
              {altreSedi.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={!destinazione || sposta.inCorso || !sede.pec_indirizzo}
            onClick={() => sposta.esegui(() => spostaCasellaPec(officeId, destinazione), "Spostare la casella PEC e le PEC non assegnate nella sede scelta?")}
          >
            {sposta.inCorso ? "Spostamento e abbinamento in corso…" : "Sposta"}
          </button>
          <Messaggio esito={sposta.esito} />
        </div>
      )}
    </form>
  );
}
