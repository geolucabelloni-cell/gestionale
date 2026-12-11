import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Registro delle consultazioni (dati delicati: si sa chi ha guardato cosa).
 * Una riga per utente e cliente ogni ora (non a ogni clic), scritta dopo la risposta: la pagina non rallenta.
 */
export function registraConsultazione(r: {
  utente: string;
  officeId: string;
  azione: "apre_scheda_cliente" | "apre_documento" | "scarica_pec";
  entita: string;
  entitaId: string;
  dettagli?: Record<string, unknown>;
}) {
  after(async () => {
    const admin = createAdminClient();
    const unOraFa = new Date(Date.now() - 60 * 60_000).toISOString();
    const { count } = await admin
      .from("audit_log")
      .select("id", { count: "exact", head: true })
      .eq("user_id", r.utente)
      .eq("azione", r.azione)
      .eq("entita_id", r.entitaId)
      .gte("created_at", unOraFa);
    if (count) return;
    await admin
      .from("audit_log")
      .insert({ azione: r.azione, entita: r.entita, entita_id: r.entitaId, office_id: r.officeId, user_id: r.utente, dettagli: (r.dettagli ?? null) as never });
  });
}
