import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * La sessione ha superato il doppio controllo (o non le serve)? Chiede al database (funzione mfa_ok).
 * Se l'aggiornamento 20 non è ancora stato eseguito la funzione non esiste: si continua come prima,
 * per non chiudere fuori nessuno.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function mfaOk(supabase: SupabaseClient<any, any, any>, aal?: unknown): Promise<boolean> {
  if (aal === "aal2") return true;
  const { data, error } = await supabase.rpc("mfa_ok");
  if (error) return error.code === "PGRST202" || /could not find the function/i.test(error.message);
  return data === true;
}
