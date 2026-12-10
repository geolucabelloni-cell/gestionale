"use client";

import { useRef, useState, useTransition } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { eseguiBackupOra } from "./actions";
import type { StatoBackup } from "@/lib/backup-notturno";

const quando = (iso: string) => new Date(iso).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });

/** Stato della copia notturna di dati e documenti nello spazio "backup" di Supabase. */
export function BackupNotturno({ stato: iniziale, cronAttivo = true }: { stato: StatoBackup | null; cronAttivo?: boolean }) {
  const [stato, setStato] = useState(iniziale);
  const [inCorso, avvia] = useTransition();
  const [giri, setGiri] = useState(0);
  const ferma = useRef(false);
  // ripete i giri da 4 minuti finché tutti i documenti hanno una copia (con la pagina aperta)
  const copiaTutto = () =>
    avvia(async () => {
      ferma.current = false;
      let s = await eseguiBackupOra();
      setStato(s);
      setGiri(1);
      for (let n = 2; !ferma.current && !s.messaggio && s.daCopiare > 0 && s.copiati + s.mancanti > 0; n++) {
        s = await eseguiBackupOra(true);
        setStato(s);
        setGiri(n);
      }
      setGiri(0);
    });
  const problema = !!stato && (!!stato.messaggio || stato.errori > 0);
  return (
    <div className={`space-y-2 rounded-lg border p-4 text-sm ${problema ? "border-red-200 bg-red-50" : "border-slate-200 bg-slate-50"}`}>
      <div className="flex items-center gap-2 font-medium">
        {problema ? <ShieldAlert size={16} className="text-red-600" /> : <ShieldCheck size={16} className="text-green-600" />}
        Copia automatica notturna (dentro Supabase)
      </div>
      {!cronAttivo && (
        <p className="rounded bg-red-100 px-2 py-1 text-red-800">
          La copia notturna automatica è ferma: su Vercel manca la variabile <b>CRON_SECRET</b>. Nel frattempo puoi usare «Esegui ora».
        </p>
      )}
      {!stato ? (
        <p className="text-slate-600">Non ancora eseguita: parte da sola ogni notte, oppure avviala ora.</p>
      ) : (
        <ul className="space-y-0.5 text-slate-700">
          <li>Ultima esecuzione: {quando(stato.fine)}</li>
          <li>Copia di tutti i dati: {stato.dati ? `salvata (${stato.dati.replace("dati/", "")}), conservata 90 giorni` : "non riuscita"}</li>
          <li>
            Documenti copiati in quel giro: {stato.copiati.toLocaleString("it-IT")}
            {stato.daCopiare > 0 && ` · ancora da copiare: ${stato.daCopiare.toLocaleString("it-IT")} (proseguirà le prossime notti)`}
            {stato.daCopiare === 0 && " · tutti i documenti hanno una copia"}
          </li>
          {stato.mancanti > 0 && <li className="text-amber-700">File non trovati nell&apos;archivio: {stato.mancanti}</li>}
          {stato.errori > 0 && !stato.messaggio && <li className="text-red-700">Copie non riuscite: {stato.errori} (verranno ritentate)</li>}
          {stato.messaggio && <li className="text-red-700">Errore: {stato.messaggio}</li>}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-secondary" disabled={inCorso} onClick={() => avvia(async () => setStato(await eseguiBackupOra()))}>
          {inCorso && !giri ? "Copia in corso (fino a 4 minuti)…" : "Esegui ora"}
        </button>
        {(stato?.daCopiare ?? 1) !== 0 && (
          <button className="btn-secondary" disabled={inCorso} onClick={copiaTutto} title="Ripete la copia finché tutti i documenti hanno una copia: tieni la pagina aperta">
            {giri ? `Giro ${giri} in corso…` : "Copia tutto adesso"}
          </button>
        )}
        {giri > 0 && (
          <button className="btn-ghost" onClick={() => (ferma.current = true)}>
            Fermati dopo questo giro
          </button>
        )}
      </div>
      {giri > 0 && <p className="text-xs text-slate-500">Tieni aperta questa pagina: ogni giro dura fino a 4 minuti. Puoi fermarti quando vuoi, la copia riprende da dove era arrivata.</p>}
    </div>
  );
}
