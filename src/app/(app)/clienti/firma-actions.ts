"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { BUCKET } from "@/lib/documenti";

const DA_TRIGGER = "00000000-0000-0000-0000-000000000000"; // la sede la copia il database dal cliente
const CARTELLA_PROCURE = "Procure";

/**
 * Registra il video della firma della procura già caricato nell'archivio dal browser:
 * documento nella cartella «Procure» della pratica, impronta (SHA-256) calcolata qui sul server e salvata nel
 * registro attività (serve a dimostrare che il video non è stato modificato), nota nel diario.
 */
export async function registraVideoFirma(input: {
  clientId: string;
  caseId: string | null;
  storagePath: string;
  mime: string;
  dimensione: number;
  secondi: number;
  nome: string;
  consenso: boolean;
}) {
  const p = await richiediProfilo();
  if (!input.consenso) return { errore: "Manca il consenso del cliente alla registrazione" };
  const supabase = await createClient();
  const { data: cliente } = await supabase.from("clients").select("id, office_id").eq("id", input.clientId).maybeSingle();
  if (!cliente || !input.storagePath.startsWith(`${cliente.office_id}/${cliente.id}/`)) return { errore: "Cliente non valido" };

  // impronta del file così com'è nell'archivio
  const { data: file, error: eDl } = await supabase.storage.from(BUCKET).download(input.storagePath);
  if (eDl || !file) return { errore: "Video non trovato nell'archivio: riprova a salvarlo" };
  const impronta = crypto
    .createHash("sha256")
    .update(Buffer.from(await file.arrayBuffer()))
    .digest("hex");

  // cartella «Procure» (creata se manca)
  let { data: cartella } = await supabase
    .from("folders")
    .select("id")
    .eq("client_id", cliente.id)
    .is("parent_id", null)
    .ilike("nome", CARTELLA_PROCURE)
    .maybeSingle();
  if (!cartella) {
    const ins = await supabase
      .from("folders")
      .insert({ client_id: cliente.id, parent_id: null, nome: CARTELLA_PROCURE, office_id: DA_TRIGGER })
      .select("id")
      .single();
    cartella =
      ins.data ??
      (await supabase.from("folders").select("id").eq("client_id", cliente.id).is("parent_id", null).ilike("nome", CARTELLA_PROCURE).maybeSingle()).data;
  }
  const durata = `${Math.floor(input.secondi / 60)} min ${input.secondi % 60} s`;
  const { data: doc, error } = await supabase
    .from("documents")
    .insert({
      client_id: cliente.id,
      case_id: input.caseId,
      office_id: DA_TRIGGER,
      folder_id: cartella?.id ?? null,
      nome: input.nome.slice(0, 200),
      storage_path: input.storagePath,
      mime_type: input.mime,
      dimensione: input.dimensione,
      uploaded_by: p.id,
      ai_tipo_documento: "Video firma procura",
      ai_riepilogo: `Registrazione video (con audio) della firma della procura, ${durata}. Consenso del cliente confermato da ${p.nome_completo || p.email}. Impronta SHA-256: ${impronta}`,
    })
    .select("id")
    .single();
  if (error || !doc) {
    await supabase.storage.from(BUCKET).remove([input.storagePath]);
    return { errore: error?.message ?? "Salvataggio non riuscito" };
  }
  await Promise.all([
    supabase.from("client_notes").insert({
      client_id: cliente.id,
      case_id: input.caseId,
      office_id: DA_TRIGGER,
      numero: 0,
      testo: `Registrata la firma della procura (video con audio, ${durata}). Consenso del cliente alla registrazione confermato.`,
      origine: "sistema",
    }),
    supabase.from("audit_log").insert({
      azione: "registra_video_firma",
      entita: "documents",
      entita_id: doc.id,
      office_id: cliente.office_id,
      user_id: p.id,
      dettagli: { cliente: cliente.id, pratica: input.caseId, sha256: impronta, secondi: input.secondi, byte: input.dimensione, consenso: true },
    }),
  ]);
  revalidatePath(`/clienti/${cliente.id}`);
  return { ok: "Video della firma salvato nella cartella «Procure»", impronta };
}
