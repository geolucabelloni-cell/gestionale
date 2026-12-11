import "server-only";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

export const MAX_TENTATIVI = 5; // password sbagliate di fila per lo stesso utente…
export const MINUTI_BLOCCO = 15; // …entro questo tempo: blocco temporaneo
const MAX_PER_IP = 30; // dallo stesso indirizzo, su più utenti (chi prova password a tappeto)

async function chiamante() {
  const h = await headers();
  return {
    ip: (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0].trim() || null,
    dispositivo: (h.get("user-agent") ?? "").slice(0, 200) || null,
  };
}

/**
 * Tentativi sbagliati di fila (dall'ultimo accesso riuscito, negli ultimi 15 minuti) e,
 * se l'utente o l'indirizzo sono bloccati, i minuti che mancano allo sblocco.
 */
export async function statoTentativi(email: string): Promise<{ falliti: number; minutiBlocco: number }> {
  const admin = createAdminClient();
  const { ip } = await chiamante();
  const da = new Date(Date.now() - MINUTI_BLOCCO * 60_000).toISOString();
  const { data: ultimi } = await admin
    .from("tentativi_accesso")
    .select("riuscito, creato_at")
    .ilike("email", email.replace(/[%_\\]/g, "\\$&"))
    .gte("creato_at", da)
    .order("creato_at", { ascending: false })
    .limit(MAX_TENTATIVI);
  const falliti: string[] = [];
  for (const t of ultimi ?? []) {
    if (t.riuscito) break;
    falliti.push(t.creato_at);
  }
  let sblocco = falliti.length >= MAX_TENTATIVI ? new Date(falliti[0]).getTime() + MINUTI_BLOCCO * 60_000 : 0;
  if (ip) {
    const { count } = await admin
      .from("tentativi_accesso")
      .select("id", { count: "exact", head: true })
      .eq("ip", ip)
      .eq("riuscito", false)
      .gte("creato_at", da);
    if ((count ?? 0) >= MAX_PER_IP) sblocco = Math.max(sblocco, Date.now() + MINUTI_BLOCCO * 60_000);
  }
  return { falliti: falliti.length, minutiBlocco: sblocco > Date.now() ? Math.max(1, Math.ceil((sblocco - Date.now()) / 60_000)) : 0 };
}

export async function registraTentativo(email: string, riuscito: boolean, userId: string | null = null) {
  const { ip, dispositivo } = await chiamante();
  await createAdminClient()
    .from("tentativi_accesso")
    .insert({ email: email.toLowerCase().slice(0, 200), riuscito, user_id: userId, ip, dispositivo });
}
