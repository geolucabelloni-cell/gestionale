import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { classificaDocumento, mimeSupportatoDaAi, aiDisponibile } from "@/lib/ai/claude";

type Db = SupabaseClient<Database>;

export const BUCKET = "documenti";

export function nomeFileSicuro(nome: string) {
  return (
    nome
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9._ -]/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 120) || "file"
  );
}

export function percorsoStorage(officeId: string, clientId: string, nome: string) {
  return `${officeId}/${clientId}/${crypto.randomUUID()}-${nomeFileSicuro(nome)}`;
}

const ESTENSIONI: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};
export function estensione(mime: string) {
  return ESTENSIONI[mime] ?? "bin";
}

/**
 * Analizza un documento con l'AI: tipo, riepilogo e spostamento nella cartella suggerita.
 * Con `smista` (documenti arrivati da WhatsApp) sceglie anche la pratica, spunta il documento nella checklist
 * e lascia una nota nel diario; se l'AI non è sicura il file resta nella cartella WhatsApp, segnato da controllare.
 * Restituisce null se il formato non è supportato o l'AI non è configurata.
 */
export async function analizzaDocumento(db: Db, documentId: string, opzioni: { sposta: boolean; rinomina?: boolean; smista?: boolean; nota?: string | null }) {
  const { data: doc } = await db.from("documents").select("*, clients(nome, cognome)").eq("id", documentId).single();
  if (!doc || !aiDisponibile() || !mimeSupportatoDaAi(doc.mime_type)) return null;

  const { data: file, error } = await db.storage.from(BUCKET).download(doc.storage_path);
  if (error || !file) throw new Error("File non trovato nell'archivio");
  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");

  const { data: cartelle } = await db.from("folders").select("id, nome, parent_id").eq("client_id", doc.client_id);
  const lista = cartelle ?? [];
  // nome completo con percorso (es. "Famiglia / Coniuge") per le sottocartelle
  const percorso = (id: string): string => {
    const f = lista.find((x) => x.id === id);
    if (!f) return "";
    return f.parent_id ? `${percorso(f.parent_id)} / ${f.nome}` : f.nome;
  };
  // le cartelle PEC (per data) non sono destinazioni per i documenti dei clienti
  const nomi = lista.map((f) => ({ id: f.id, nome: percorso(f.id) })).filter((n) => !/^pec( \/|$)/i.test(n.nome));
  const cliente = doc.clients ? `${doc.clients.nome} ${doc.clients.cognome}` : "";

  // pratiche aperte e documenti che mancano ancora (per capire a cosa serve il file)
  const pratiche: { id: string; tipo: string; numero: number; mancanti: { id: string; voce: string }[] }[] = [];
  if (opzioni.smista && !doc.case_id) {
    const { data: aperte } = await db
      .from("cases")
      .select("id, tipo, descrizione, riferimento_esterno, case_checklist(id, voce, fatto)")
      .eq("client_id", doc.client_id)
      .is("eliminato_at", null)
      .not("stato", "in", "(conclusa_positiva,conclusa_negativa,archiviata)")
      .order("data_apertura", { ascending: false })
      .limit(10);
    (aperte ?? []).forEach((c, i) =>
      pratiche.push({
        id: c.id,
        tipo: [c.tipo, c.descrizione, c.riferimento_esterno ? `rif. ${c.riferimento_esterno}` : null].filter(Boolean).join(" – "),
        numero: i + 1,
        mancanti: (c.case_checklist ?? []).filter((v) => !v.fatto).map((v) => ({ id: v.id, voce: v.voce })),
      }),
    );
  }

  const ris = await classificaDocumento(
    base64,
    doc.mime_type!,
    nomi.map((n) => n.nome),
    cliente,
    pratiche.map((p) => ({ numero: p.numero, descrizione: p.tipo, mancanti: p.mancanti.map((m) => m.voce) })),
    opzioni.nota,
  );
  const dubbio = opzioni.smista && !ris.sicuro;

  const update: Database["public"]["Tables"]["documents"]["Update"] = {
    ai_tipo_documento: ris.tipo_documento,
    ai_riepilogo: (dubbio ? "Da controllare: " : "") + ris.riepilogo + (ris.scadenza ? ` (scadenza: ${ris.scadenza})` : ""),
  };
  const dest = nomi.find((n) => n.nome.toLowerCase() === ris.cartella_suggerita.toLowerCase());
  if (opzioni.sposta && dest && !dubbio) update.folder_id = dest.id;
  if (opzioni.rinomina && ris.nome_file_suggerito && !dubbio) {
    const ext = doc.nome.includes(".") ? doc.nome.slice(doc.nome.lastIndexOf(".")) : "";
    update.nome = ris.nome_file_suggerito + ext;
  }
  const pratica = !dubbio ? pratiche.find((p) => p.numero === ris.pratica) : undefined;
  if (pratica) update.case_id = pratica.id;
  await db.from("documents").update(update).eq("id", documentId);

  if (opzioni.smista) {
    // documento richiesto arrivato: si spunta nella checklist della pratica
    const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
    const voce =
      ris.voce_checklist && !dubbio
        ? (pratica ?? pratiche.find((p) => p.mancanti.some((m) => norm(m.voce) === norm(ris.voce_checklist!))))?.mancanti.find(
            (m) => norm(m.voce) === norm(ris.voce_checklist!),
          )
        : undefined;
    if (voce)
      await db
        .from("case_checklist")
        .update({ fatto: true, document_id: documentId, fatto_at: new Date().toISOString(), nota: "Ricevuto su WhatsApp" })
        .eq("id", voce.id)
        .eq("fatto", false);
    const dove = dubbio ? "lasciato nella cartella WhatsApp: da controllare" : `→ ${dest?.nome ?? "WhatsApp"}`;
    await db.from("client_notes").insert({
      office_id: doc.office_id,
      client_id: doc.client_id,
      case_id: pratica?.id ?? doc.case_id ?? null,
      numero: 0,
      testo:
        `[Documento ricevuto su WhatsApp] ${ris.tipo_documento} ${dove}` +
        (pratica ? `, pratica «${pratica.tipo.split(" – ")[0]}»` : "") +
        (voce ? `. Spuntato nella checklist: «${voce.voce}»` : "") +
        `\n${ris.riepilogo}`,
      origine: "whatsapp",
    });
  }
  return ris;
}
