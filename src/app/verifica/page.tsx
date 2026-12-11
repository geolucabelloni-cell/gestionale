import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mfaOk } from "@/lib/doppio-controllo";
import { Verifica } from "./verifica";

/** Doppio controllo: attivazione dell'app di autenticazione oppure inserimento del codice a 6 cifre. */
export default async function VerificaPage({ searchParams }: PageProps<"/verifica">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: sessione } = await supabase.auth.getClaims();
  if (!sessione?.claims?.sub) redirect("/login");
  const [{ data: fattori }, ok, { data: obbligo }] = await Promise.all([
    supabase.auth.mfa.listFactors(),
    mfaOk(supabase),
    supabase.from("impostazioni_rete").select("valore").eq("chiave", "mfa_obbligatoria").maybeSingle(),
  ]);
  const attivi = (fattori?.totp ?? []).filter((f) => f.status === "verified").map((f) => ({ id: f.id, nome: f.friendly_name ?? "App" }));
  const aggiungi = sp.attiva === "1";
  // già a posto e non sta aggiungendo un'app: alla pagina iniziale
  if (ok === true && sessione.claims.aal === "aal2" && !aggiungi) redirect("/");
  if (ok === true && !attivi.length && !aggiungi) redirect("/");
  const nome = process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO";
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-600 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center text-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-iostraniero.png" alt={nome} className="mx-auto mb-2 h-24 w-24" />
          <p className="text-sm text-white/80">Doppio controllo all&apos;accesso</p>
        </div>
        <div className="card p-6">
          <Verifica
            attivi={attivi}
            modo={attivi.length && !(aggiungi && sessione.claims.aal === "aal2") ? "codice" : "attiva"}
            obbligatoria={obbligo?.valore === true}
          />
        </div>
      </div>
    </main>
  );
}
