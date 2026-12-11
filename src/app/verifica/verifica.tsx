"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Props = { attivi: { id: string; nome: string }[]; modo: "codice" | "attiva"; obbligatoria: boolean };

function CampoCodice({ onCodice, inCorso }: { onCodice: (c: string) => void; inCorso: boolean }) {
  const [codice, setCodice] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onCodice(codice);
      }}
    >
      <label className="label" htmlFor="codice">
        Codice a 6 cifre
      </label>
      <input
        id="codice"
        className="input text-center font-mono text-2xl tracking-[0.4em]"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        autoFocus
        value={codice}
        onChange={(e) => setCodice(e.target.value.replace(/\D/g, ""))}
      />
      <button className="btn-primary w-full justify-center" disabled={codice.length !== 6 || inCorso}>
        {inCorso ? "Verifica…" : "Conferma"}
      </button>
    </form>
  );
}

export function Verifica({ attivi, modo, obbligatoria }: Props) {
  const supabase = createClient();
  const router = useRouter();
  const [errore, setErrore] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  const [nuovo, setNuovo] = useState<{ id: string; qr: string; segreto: string } | null>(null);

  // attivazione: si prepara il QR code da inquadrare con l'app
  useEffect(() => {
    if (modo !== "attiva") return;
    (async () => {
      const { data: elenco } = await supabase.auth.mfa.listFactors();
      // tentativi lasciati a metà: si tolgono
      for (const f of elenco?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Telefono ${new Date().toLocaleDateString("it-IT")} ${Date.now() % 10000}`,
        issuer: "IOSTRANIERO",
      });
      if (error || !data) return setErrore("Non è stato possibile preparare l'attivazione: " + (error?.message ?? ""));
      setNuovo({ id: data.id, qr: data.totp.qr_code, segreto: data.totp.secret });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo]);

  const verifica = (factorId: string, code: string) =>
    avvia(async () => {
      setErrore(null);
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
      if (error) return setErrore(/invalid|expired/i.test(error.message) ? "Codice non valido o scaduto: usa quello che vedi adesso nell'app." : error.message);
      router.replace("/");
      router.refresh();
    });

  return (
    <div className="space-y-4 text-sm">
      {modo === "codice" ? (
        <>
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} className="text-brand-600" /> Inserisci il codice dell&apos;app
          </div>
          <p className="text-slate-600">
            Apri l&apos;app di autenticazione sul telefono (Google Authenticator, Microsoft Authenticator…) e scrivi il codice di «IOSTRANIERO».
          </p>
          <CampoCodice inCorso={inCorso} onCodice={(c) => verifica(attivi[0].id, c)} />
          <p className="text-xs text-slate-500">
            Telefono perso o cambiato? Chiedi al titolare o alla sede centrale di azzerare il doppio controllo del tuo utente.
          </p>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} className="text-brand-600" /> Attiva il doppio controllo
          </div>
          {obbligatoria && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
              Per entrare nel gestionale serve il doppio controllo: richiede un minuto, solo la prima volta.
            </p>
          )}
          <ol className="list-decimal space-y-1 pl-5 text-slate-600">
            <li>Installa sul telefono un&apos;app di autenticazione: Google Authenticator o Microsoft Authenticator (gratuite).</li>
            <li>Nell&apos;app tocca «+» e inquadra il codice qui sotto.</li>
            <li>Scrivi il codice a 6 cifre che compare nell&apos;app.</li>
          </ol>
          {nuovo ? (
            <>
              <div className="flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={nuovo.qr} alt="Codice QR da inquadrare con l'app" className="h-48 w-48 rounded border border-slate-200 bg-white p-2" />
              </div>
              <details className="text-xs text-slate-500">
                <summary className="cursor-pointer">Non riesci a inquadrarlo? Inserisci la chiave a mano</summary>
                <code className="mt-1 block break-all rounded bg-slate-100 p-2 font-mono text-slate-700" data-testid="segreto-mfa">
                  {nuovo.segreto}
                </code>
              </details>
              <CampoCodice inCorso={inCorso} onCodice={(c) => verifica(nuovo.id, c)} />
            </>
          ) : (
            !errore && <p className="animate-pulse text-slate-500">Preparazione del codice QR…</p>
          )}
        </>
      )}
      {errore && <p className="text-red-600">{errore}</p>}
      <form action="/auth/esci" method="post" className="text-center">
        <button className="text-xs text-slate-500 hover:underline">Esci</button>
      </form>
    </div>
  );
}
