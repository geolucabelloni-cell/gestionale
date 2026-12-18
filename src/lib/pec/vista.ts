import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

type Db = SupabaseClient<Database>;

export const TIPI_RICEVUTA = [
  "accettazione",
  "non-accettazione",
  "presa-in-carico",
  "avvenuta-consegna",
  "errore-consegna",
  "preavviso-errore-consegna",
  "rilevazione-virus",
];
const ERRORI = ["non-accettazione", "errore-consegna", "preavviso-errore-consegna", "rilevazione-virus"];

export type StatoConsegna = { etichetta: string; colore: string; ricevute: { id: string; tipo: string; data: string }[] };

export const SELECT_PEC =
  "id, office_id, direzione, tipo, message_id, mittente, destinatari, oggetto, testo, data, allegati, client_id, case_id, smistamento, ai_riassunto, ai_motivo, sollecito_id, storage_path";

/** Stato di consegna dei messaggi inviati, dalle ricevute arrivate (accettazione, consegna, errori). */
export async function statiConsegna(db: Db, messageIds: string[]): Promise<Map<string, StatoConsegna>> {
  const mappa = new Map<string, StatoConsegna>();
  if (!messageIds.length) return mappa;
  const { data } = await db.from("pec_messaggi").select("id, tipo, data, riferimento").in("riferimento", messageIds).in("tipo", TIPI_RICEVUTA).order("data");
  for (const id of messageIds) {
    const ricevute = (data ?? []).filter((r) => r.riferimento === id).map(({ id, tipo, data }) => ({ id, tipo, data }));
    const tipi = ricevute.map((r) => r.tipo);
    mappa.set(
      id,
      tipi.some((t) => ERRORI.includes(t))
        ? { etichetta: "Non consegnata", colore: "bg-red-100 text-red-700", ricevute }
        : tipi.includes("avvenuta-consegna")
          ? { etichetta: "Consegnata", colore: "bg-green-100 text-green-700", ricevute }
          : tipi.includes("accettazione")
            ? { etichetta: "Accettata, in consegna", colore: "bg-amber-100 text-amber-700", ricevute }
            : { etichetta: "In attesa di ricevute", colore: "bg-slate-100 text-slate-600", ricevute },
    );
  }
  return mappa;
}

export const NOMI_RICEVUTA: Record<string, string> = {
  accettazione: "Accettazione",
  "non-accettazione": "Non accettazione",
  "presa-in-carico": "Presa in carico",
  "avvenuta-consegna": "Avvenuta consegna",
  "errore-consegna": "Errore di consegna",
  "preavviso-errore-consegna": "Preavviso di mancata consegna",
  "rilevazione-virus": "Virus rilevato",
};

export type AllegatoVista = { nome: string; dimensione?: number };
export function allegatiDi(j: unknown): AllegatoVista[] {
  return Array.isArray(j) ? j.filter((a): a is AllegatoVista => !!a && typeof a === "object" && typeof (a as AllegatoVista).nome === "string") : [];
}
