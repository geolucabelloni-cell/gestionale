import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mfaOk } from "@/lib/doppio-controllo";

export type Profilo = {
  id: string;
  email: string | null;
  nome_completo: string;
  ruolo: "admin_rete" | "titolare" | "operatore";
  office_id: string | null;
  sede_nome: string | null;
  /** false: la sessione deve ancora superare il doppio controllo (codice dell'app) */
  mfaOk: boolean;
};

/** Profilo dell'utente collegato (una sola query per richiesta). */
export const getProfilo = cache(async (): Promise<Profilo | null> => {
  const supabase = await createClient();
  // identità verificata dalla firma del token (senza una chiamata a Supabase a ogni pagina)
  const { data: sessione } = await supabase.auth.getClaims();
  const userId = sessione?.claims?.sub;
  if (!userId) return null;
  const [{ data }, mfa] = await Promise.all([
    supabase.from("profiles").select("id, email, nome_completo, ruolo, office_id, attivo, offices(nome)").eq("id", userId).single(),
    // sessione già con il doppio controllo: nessuna domanda al database
    mfaOk(supabase, sessione.claims.aal),
  ]);
  if (!data || !data.attivo) return null;
  return {
    id: data.id,
    email: data.email,
    nome_completo: data.nome_completo,
    ruolo: data.ruolo,
    office_id: data.office_id,
    sede_nome: data.offices?.nome ?? null,
    mfaOk: mfa,
  };
});

/**
 * Utente collegato E con il doppio controllo superato (se gli serve). Va chiamata da ogni pagina e azione:
 * molte azioni usano poi la chiave di servizio, che salta le regole del database.
 */
export async function richiediProfilo() {
  const p = await getProfilo();
  if (!p) redirect("/login");
  if (!p.mfaOk) redirect("/verifica");
  return p;
}

export async function richiediRuolo(...ruoli: Profilo["ruolo"][]) {
  const p = await richiediProfilo();
  if (!ruoli.includes(p.ruolo)) redirect("/");
  return p;
}

export const ETICHETTE_RUOLO: Record<Profilo["ruolo"], string> = {
  admin_rete: "Sede centrale",
  titolare: "Titolare sede",
  operatore: "Operatore",
};
