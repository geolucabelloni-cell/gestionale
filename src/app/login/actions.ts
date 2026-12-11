"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mfaOk } from "@/lib/doppio-controllo";
import { MAX_TENTATIVI, MINUTI_BLOCCO, registraTentativo, statoTentativi } from "@/lib/tentativi-accesso";

const minuti = (n: number) => `${n} minut${n === 1 ? "o" : "i"}`;

export async function accedi(_: unknown, formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { errore: "Inserisci email e password" };
  // dopo 5 password sbagliate di fila: 15 minuti di attesa (la password non viene neppure provata)
  const prima = await statoTentativi(email);
  if (prima.minutiBlocco)
    return {
      errore: `Troppi tentativi sbagliati: accesso bloccato per ${minuti(prima.minutiBlocco)}. Se hai dimenticato la password usa «Password dimenticata?».`,
    };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  await registraTentativo(email, !error, data?.user?.id ?? null);
  if (error) {
    const rimasti = MAX_TENTATIVI - prima.falliti - 1;
    if (rimasti <= 0)
      return {
        errore: `Troppi tentativi sbagliati: accesso bloccato per ${minuti(MINUTI_BLOCCO)}. Se hai dimenticato la password usa «Password dimenticata?».`,
      };
    return {
      errore:
        rimasti <= 2
          ? `Email o password non corretti. Ancora ${rimasti} tentativ${rimasti === 1 ? "o" : "i"} prima del blocco di ${MINUTI_BLOCCO} minuti.`
          : "Email o password non corretti",
    };
  }
  // doppio controllo attivo (o obbligatorio): prima il codice dell'app
  redirect((await mfaOk(supabase)) ? "/" : "/verifica");
}
