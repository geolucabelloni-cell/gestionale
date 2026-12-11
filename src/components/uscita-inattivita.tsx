"use client";

import { useEffect, useRef, useState } from "react";
import { MINUTI_INATTIVITA } from "@/lib/inattivita";

const AVVISO_SECONDI = 120;
const CHIAVE = "iostraniero-ultima-attivita";

const leggi = () => {
  try {
    return Number(localStorage.getItem(CHIAVE)) || Date.now();
  } catch {
    return Date.now();
  }
};
const scrivi = (t: number) => {
  try {
    localStorage.setItem(CHIAVE, String(t));
  } catch {
    /* navigazione privata: vale solo questa scheda */
  }
};

/**
 * Uscita automatica dopo 60 minuti senza usare il gestionale (in nessuna scheda): due minuti prima compare un avviso.
 * Dopo l'uscita servono di nuovo password e codice dell'app.
 */
export function UscitaInattivita() {
  const [restanti, setRestanti] = useState<number | null>(null);
  const ultima = useRef(0);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    ultima.current = Date.now();
    scrivi(ultima.current);
    const attivita = () => {
      const ora = Date.now();
      if (ora - ultima.current > 15_000) {
        ultima.current = ora;
        scrivi(ora);
      }
    };
    const eventi = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    eventi.forEach((e) => window.addEventListener(e, attivita, { passive: true }));
    const timer = setInterval(() => {
      const ferma = (Date.now() - Math.max(leggi(), ultima.current)) / 1000; // l'attività in altre schede conta
      const mancano = MINUTI_INATTIVITA * 60 - ferma;
      if (mancano <= 0) {
        clearInterval(timer);
        form.current?.requestSubmit();
      } else setRestanti(mancano <= AVVISO_SECONDI ? Math.ceil(mancano) : null);
    }, 1000);
    return () => {
      clearInterval(timer);
      eventi.forEach((e) => window.removeEventListener(e, attivita));
    };
  }, []);

  return (
    <>
      <form ref={form} action="/auth/esci?motivo=inattivita" method="post" hidden />
      {restanti !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="alertdialog" aria-label="Uscita per inattività">
          <div className="card max-w-sm space-y-3 p-5 text-sm">
            <p className="font-semibold">Sei ancora lì?</p>
            <p>
              Per sicurezza, tra{" "}
              <b>
                {Math.floor(restanti / 60)}:{String(restanti % 60).padStart(2, "0")}
              </b>{" "}
              uscirai dal gestionale perché non lo usi da quasi {MINUTI_INATTIVITA} minuti.
            </p>
            <button
              className="btn-primary w-full justify-center"
              onClick={() => {
                ultima.current = Date.now();
                scrivi(ultima.current);
                setRestanti(null);
              }}
            >
              Resta collegato
            </button>
          </div>
        </div>
      )}
    </>
  );
}
