import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Bot, Download, Paperclip } from "lucide-react";
import { dataOra } from "@/lib/format";
import { allegatiDi, NOMI_RICEVUTA, type StatoConsegna } from "@/lib/pec/vista";
import { SmistaPec } from "./azioni";

export type RigaPec = {
  id: string;
  direzione: string;
  tipo: string;
  message_id: string;
  mittente: string | null;
  destinatari: string[];
  oggetto: string | null;
  testo: string | null;
  data: string;
  allegati: unknown;
  client_id: string | null;
  case_id: string | null;
  office_id: string;
  smistamento: string;
  ai_riassunto: string | null;
  ai_motivo: string | null;
  sollecito_id: string | null;
  storage_path: string | null;
};

/** Elenco di PEC (arrivate o inviate). Le PEC da smistare mostrano i comandi per assegnarle. */
export function ElencoPec({
  messaggi,
  stati,
  clienti,
  pratiche,
  vuoto,
  smista,
  altreSedi,
}: {
  messaggi: RigaPec[];
  stati?: Map<string, StatoConsegna>;
  clienti?: Map<string, { id: string; nome: string; cognome: string }>;
  pratiche?: Map<string, string>;
  vuoto: string;
  smista?: boolean;
  /** PEC di clienti registrati in un'altra sede: la sede e (se l'utente la vede) il cliente da proporre */
  altreSedi?: Map<string, { sede: string; cliente: { id: string; nome: string; cognome: string } | null }>;
}) {
  if (!messaggi.length) return <p className="card px-4 py-8 text-center text-sm text-slate-500">{vuoto}</p>;
  return (
    <ul className="card divide-y divide-slate-100" aria-label="Messaggi PEC">
      {messaggi.map((m) => {
        const cliente = m.client_id ? clienti?.get(m.client_id) : undefined;
        const stato = stati?.get(m.message_id);
        const allegati = allegatiDi(m.allegati);
        const uscita = m.direzione === "out";
        return (
          <li key={m.id} className="space-y-1.5 px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {uscita ? (
                <ArrowUpRight size={16} className="text-brand-600" aria-label="Inviata" />
              ) : (
                <ArrowDownLeft size={16} className="text-green-600" aria-label="Ricevuta" />
              )}
              <span className="font-medium">{m.oggetto || "(senza oggetto)"}</span>
              {m.sollecito_id && <span className="badge bg-brand-50 text-brand-700">sollecito</span>}
              {m.smistamento === "automatica" && (
                <span className="badge bg-violet-50 text-violet-700" title={m.ai_motivo ?? undefined}>
                  <Bot size={12} className="mr-1 inline" />
                  assegnata in automatico
                </span>
              )}
              {stato && (
                <span className={`badge ${stato.colore}`} title={stato.ricevute.map((r) => `${NOMI_RICEVUTA[r.tipo] ?? r.tipo} ${dataOra(r.data)}`).join("\n")}>
                  {stato.etichetta}
                </span>
              )}
              <span className="ml-auto text-xs text-slate-500">{dataOra(m.data)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>{uscita ? `A: ${m.destinatari.join(", ")}` : `Da: ${m.mittente ?? "?"}`}</span>
              {cliente && (
                <Link href={`/clienti/${cliente.id}?tab=pratiche&pratica=${m.case_id ?? "generale"}&sez=pec`} className="text-brand-700 hover:underline">
                  {cliente.cognome} {cliente.nome}
                  {m.case_id && pratiche?.get(m.case_id) ? ` · ${pratiche.get(m.case_id)}` : ""}
                </Link>
              )}
              {allegati.length > 0 && (
                <span className="flex items-center gap-1">
                  <Paperclip size={12} /> {allegati.map((a) => a.nome).join(", ")}
                </span>
              )}
              {m.storage_path && (
                <a
                  href={`/api/pec/${m.id}`}
                  className="flex items-center gap-1 text-brand-700 hover:underline"
                  title="Messaggio originale firmato dal gestore (vale come prova)"
                >
                  <Download size={12} /> originale .eml
                </a>
              )}
            </div>
            {m.ai_riassunto ? (
              <p className="text-sm text-slate-700">{m.ai_riassunto}</p>
            ) : m.testo ? (
              <details className="text-sm text-slate-600">
                <summary className="cursor-pointer text-xs text-slate-500">Testo</summary>
                <p className="mt-1 whitespace-pre-line">{m.testo.slice(0, 3000)}</p>
              </details>
            ) : null}
            {smista && m.smistamento === "da_smistare" && (
              <div className="pt-1">
                {m.ai_motivo && <p className="mb-1 text-xs text-amber-700">{m.ai_motivo}</p>}
                {altreSedi?.get(m.id) && (
                  <p className="mb-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900" role="note">
                    ⚠️ È cliente della sede {altreSedi.get(m.id)!.sede}
                    {altreSedi.get(m.id)!.cliente
                      ? `: ${altreSedi.get(m.id)!.cliente!.cognome} ${altreSedi.get(m.id)!.cliente!.nome}. Assegnandola, la PEC passa a quella sede.`
                      : ". Non lavori in quella sede: chiedi alla sede centrale di assegnarla, senza creare un doppione."}
                  </p>
                )}
                <SmistaPec pecId={m.id} suggerito={cliente ?? altreSedi?.get(m.id)?.cliente ?? null} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
