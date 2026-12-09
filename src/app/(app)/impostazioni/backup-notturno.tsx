"use client";

import { useState, useTransition } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { eseguiBackupOra } from "./actions";
import type { StatoBackup } from "@/lib/backup-notturno";

const quando = (iso: string) => new Date(iso).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });

/** Stato della copia notturna di dati e documenti nello spazio "backup" di Supabase. */
export function BackupNotturno({ stato: iniziale, cronAttivo = true }: { stato: StatoBackup | null; cronAttivo?: boolean }) {
  const [stato, setStato] = useState(iniziale);
  const [inCorso, avvia] = useTransition();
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
      <button className="btn-secondary" disabled={inCorso} onClick={() => avvia(async () => setStato(await eseguiBackupOra()))}>
        {inCorso ? "Copia in corso (fino a 4 minuti)…" : "Esegui ora"}
      </button>
    </div>
  );
}
