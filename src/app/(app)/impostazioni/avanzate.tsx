"use client";

import { useState, useTransition } from "react";
import { impostaImportazione, impostaMfaObbligatoria } from "./actions";

/** Strumenti usati raramente, nascosti in fondo alla pagina (solo sede centrale). */
export function Avanzate({ importazione, mfaObbligatoria }: { importazione: boolean; mfaObbligatoria: boolean }) {
  const [attiva, setAttiva] = useState(importazione);
  const [mfa, setMfa] = useState(mfaObbligatoria);
  const [msg, setMsg] = useState<{ ok?: string; errore?: string } | null>(null);
  const [inCorso, avvia] = useTransition();
  return (
    <details className="card p-5 text-sm">
      <summary className="cursor-pointer font-semibold text-slate-500">Avanzate</summary>
      <div className="mt-4 space-y-3">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={attiva}
            disabled={inCorso}
            onChange={(e) => {
              const v = e.target.checked;
              setAttiva(v); // subito visibile; torna indietro se il salvataggio non riesce
              avvia(async () => {
                const r = await impostaImportazione(v);
                setMsg(r);
                if (r.errore) setAttiva(!v);
              });
            }}
          />
          <span>
            <strong>Importazione da TeamSystem</strong>
            <br />
            <span className="text-slate-500">
              Mostra nel menu la pagina per importare anagrafiche, note e documenti dal vecchio gestionale. Visibile solo alla sede centrale. Spegnila a importazione finita.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={mfa}
            disabled={inCorso}
            onChange={(e) => {
              const v = e.target.checked;
              setMfa(v);
              avvia(async () => {
                const r = await impostaMfaObbligatoria(v);
                setMsg(r);
                if (r.errore) setMfa(!v);
              });
            }}
          />
          <span>
            <strong>Doppio controllo obbligatorio per tutti</strong>
            <br />
            <span className="text-slate-500">
              Per entrare servirà sempre anche il codice dell&apos;app sul telefono. Chi non l&apos;ha ancora attivato lo attiverà al primo accesso. Prima attivalo sul tuo
              utente (Il mio profilo).
            </span>
          </span>
        </label>
        {msg && <p className={msg.errore ? "text-red-600" : "text-green-700"}>{msg.errore ?? msg.ok}</p>}
      </div>
    </details>
  );
}
