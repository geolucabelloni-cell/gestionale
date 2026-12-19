import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** Tag dello studio (es. «2438ss») e pratiche aperte dei clienti: da mostrare accanto al nome nelle chat. */
export async function riassuntoClienti(db: SupabaseClient<Database>, ids: string[]) {
  const out = new Map<string, { tag: string[]; pratiche: string[] }>();
  if (!ids.length) return out;
  const [{ data: clienti }, { data: pratiche }] = await Promise.all([
    db.from("clients").select("id, tags").in("id", ids),
    db
      .from("cases")
      .select("client_id, tipo")
      .in("client_id", ids)
      .is("eliminato_at", null)
      .not("stato", "in", "(conclusa_positiva,conclusa_negativa,archiviata)")
      .order("data_apertura", { ascending: false }),
  ]);
  for (const c of clienti ?? []) out.set(c.id, { tag: (c.tags ?? []).filter((t) => /^\d{2,5}[a-z]+$/i.test(t)).map((t) => t.toUpperCase()), pratiche: [] });
  for (const p of pratiche ?? []) {
    const r = out.get(p.client_id);
    if (r && !r.pratiche.includes(p.tipo)) r.pratiche.push(p.tipo);
  }
  return out;
}
