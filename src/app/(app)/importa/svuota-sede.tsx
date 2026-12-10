"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { svuotaSedeAction } from "./svuota-actions";

/** Ripartire da zero prima di una nuova importazione (sede centrale). */
export function SvuotaSede({ sedi }: { sedi: { id: string; nome: string }[] }) {
  const [sede, setSede] = useState(sedi[0]?.id ?? "");
  const [frase, setFrase] = useState("");
  const [esito, setEsito] = useState<Awaited<ReturnType<typeof svuotaSedeAction>> | null>(null);
  const [inCorso, avvia] = useTransition();
  const router = useRouter();
  const nome = sedi.find((s) => s.id === sede)?.nome ?? "";
  return (
    <details className="card border-red-200 p-5 text-sm">
      <summary className="cursor-pointer font-semibold text-red-700">Ripartire da zero: svuota i dati di una sede prima di importare di nuovo</summary>
      <div className="mt-4 space-y-3">
        <p>
          Cancella <b>clienti, pratiche, diario, documenti, pagamenti, agenda, attività, pipeline, messaggi WhatsApp e PEC</b> della sede. Restano sede, utenti,
          modelli e impostazioni (WhatsApp, Callbell, PEC). Le PEC vengono rilette dalla casella e ricollegate ai clienti importati.
        </p>
        <p className="text-slate-600">
          Prima di cancellare viene fatta una copia di sicurezza completa nello spazio di backup («prima-di-svuotare-…»). Ci vogliono alcuni minuti: non
          chiudere la pagina.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label">Sede</label>
            <select className="input" value={sede} onChange={(e) => setSede(e.target.value)} disabled={inCorso}>
              {sedi.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="frase-svuota">
              Scrivi CANCELLA TUTTO per confermare
            </label>
            <input id="frase-svuota" className="input" value={frase} onChange={(e) => setFrase(e.target.value)} disabled={inCorso} autoComplete="off" />
          </div>
          <button
            type="button"
            className="btn-danger"
            disabled={inCorso || frase.trim().toUpperCase() !== "CANCELLA TUTTO"}
            onClick={() => {
              if (!confirm(`Cancellare definitivamente tutti i clienti e i dati della sede «${nome}»?`)) return;
              avvia(async () => {
                setEsito(await svuotaSedeAction(sede, frase));
                setFrase("");
                router.refresh();
              });
            }}
          >
            {inCorso ? "Copia di sicurezza e cancellazione in corso…" : "Svuota la sede"}
          </button>
        </div>
        {esito?.errore && <p className="text-red-600">{esito.errore}</p>}
        {esito && !esito.errore && (
          <p className="text-green-700">
            Sede svuotata: {esito.clienti} clienti, {esito.documenti} documenti, {esito.pec} PEC cancellati. Copia di sicurezza: {esito.backup}. Ora puoi
            importare il backup qui sotto.
          </p>
        )}
      </div>
    </details>
  );
}
