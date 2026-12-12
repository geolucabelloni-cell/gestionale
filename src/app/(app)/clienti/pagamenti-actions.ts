"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { leggiImporto } from "@/lib/importi";
import { oggiRoma } from "@/lib/tempo";
import type { Database } from "@/lib/database.types";

type Esito = { errore?: string; ok?: string; id?: string } | null;
const t = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};

export async function registraIncasso(_: Esito, f: FormData): Promise<Esito> {
  await richiediProfilo();
  // gli incassi non si modificano né si cancellano: restano tracciati (eventualmente annullati con motivo)
  const supabase = await createClient();
  const clientId = String(f.get("client_id"));
  const importo = leggiImporto(t(f, "importo"));
  if (!importo || importo <= 0) return { errore: "Scrivi un importo valido, es. 150 o 150,50" };
  if (importo > 100000) return { errore: "Importo troppo alto: controlla le cifre" };
  const data = t(f, "data") ?? oggiRoma();
  if (data > oggiRoma()) return { errore: "La data dell'incasso non può essere nel futuro" };
  const { data: riga, error } = await supabase
    .from("payments")
    .insert({
      client_id: clientId,
      office_id: "00000000-0000-0000-0000-000000000000", // impostata dal database in base al cliente
      case_id: t(f, "case_id"),
      data,
      importo,
      metodo: (t(f, "metodo") ?? "contanti") as Database["public"]["Enums"]["metodo_pagamento"],
      descrizione: t(f, "descrizione"),
      anno: 0, // calcolato dal database
      numero_ricevuta: 0, // progressivo calcolato dal database
    })
    .select("id, numero_ricevuta, anno")
    .single();
  if (error) return { errore: "Incasso non registrato: " + error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: `Incasso registrato – ricevuta n. ${riga.numero_ricevuta}/${riga.anno}`, id: riga.id };
}

export async function annullaIncasso(id: string, motivo: string, clientId: string) {
  const p = await richiediProfilo();
  if (p.ruolo === "operatore") return { errore: "Solo il titolare può annullare un incasso" };
  if (!motivo.trim()) return { errore: "Indica il motivo dell'annullamento" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").update({ annullato: true, annullato_motivo: motivo.trim() }).eq("id", id).select("id");
  if (error) return { errore: error.message };
  if (!data?.length) return { errore: "Non hai i permessi per annullare questo incasso" };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Incasso annullato" };
}

export async function salvaCompenso(caseId: string, valore: string, clientId: string) {
  await richiediProfilo();
  const importo = valore.trim() === "" ? null : leggiImporto(valore);
  if (valore.trim() !== "" && importo === null) return { errore: "Importo non valido" };
  const supabase = await createClient();
  const { error } = await supabase.from("cases").update({ compenso: importo }).eq("id", caseId);
  if (error) return { errore: error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Compenso salvato" };
}

/** Correzione di un pagamento storico (importato dalle note di TeamSystem, senza ricevuta). Titolare o sede centrale. */
export async function modificaPagamentoStorico(id: string, f: { importo: string; data: string; metodo: string; descrizione: string }, clientId: string) {
  const p = await richiediProfilo();
  if (p.ruolo === "operatore") return { errore: "Solo il titolare può correggere un pagamento" };
  const importo = leggiImporto(f.importo);
  if (importo === null || importo <= 0) return { errore: "Importo non valido" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data)) return { errore: "Data non valida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("modifica_pagamento_storico", {
    id_pagamento: id,
    nuovo_importo: importo,
    nuova_data: f.data,
    nuovo_metodo: f.metodo as Database["public"]["Enums"]["metodo_pagamento"],
    nuova_descrizione: f.descrizione,
  });
  if (error) return { errore: error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Pagamento corretto" };
}

export async function eliminaPagamentoStorico(id: string, clientId: string) {
  const p = await richiediProfilo();
  if (p.ruolo === "operatore") return { errore: "Solo il titolare può eliminare un pagamento" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("elimina_pagamento_storico", { id_pagamento: id });
  if (error) return { errore: error.message };
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Pagamento eliminato" };
}
