"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

/** Il mio profilo → doppio controllo: stato, aggiunta di un telefono, disattivazione (se non obbligatorio). */
export function DoppioControllo({ app, obbligatoria }: { app: { id: string; nome: string; dal: string }[]; obbligatoria: boolean }) {
  const [errore, setErrore] = useState<string | null>(null);
  const [inCorso, avvia] = useTransition();
  const router = useRouter();
  if (!app.length)
    return (
      <div className="space-y-2 text-sm">
        <p className="flex items-center gap-2 text-amber-700">
          <ShieldAlert size={16} /> Non attivo: per entrare basta la password.
        </p>
        <Link href="/verifica?attiva=1" className="btn-primary inline-flex">
          Attiva il doppio controllo
        </Link>
      </div>
    );
  return (
    <div className="space-y-2 text-sm">
      <p className="flex items-center gap-2 text-green-700">
        <ShieldCheck size={16} /> Attivo: all&apos;accesso serve anche il codice dell&apos;app sul telefono.
      </p>
      <ul className="text-slate-600">
        {app.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2">
            {a.nome} <span className="text-xs text-slate-400">dal {new Date(a.dal).toLocaleDateString("it-IT")}</span>
            {(app.length > 1 || !obbligatoria) && (
              <button
                className="btn-ghost px-2 py-0.5 text-xs text-red-600"
                disabled={inCorso}
                onClick={() => {
                  if (!confirm(app.length > 1 ? "Togliere questo telefono?" : "Disattivare il doppio controllo? Per entrare basterà la password.")) return;
                  avvia(async () => {
                    const { error } = await createClient().auth.mfa.unenroll({ factorId: a.id });
                    if (error) return setErrore(error.message);
                    router.refresh();
                  });
                }}
              >
                Togli
              </button>
            )}
          </li>
        ))}
      </ul>
      <Link href="/verifica?attiva=1" className="btn-secondary inline-flex">
        Aggiungi un altro telefono
      </Link>
      {errore && <p className="text-red-600">{errore}</p>}
    </div>
  );
}
