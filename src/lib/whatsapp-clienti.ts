import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { analizzaDocumento, BUCKET, percorsoStorage } from "@/lib/documenti";
import { createAdminClient } from "@/lib/supabase/admin";
import { cognomeNelNome, tagDalNome } from "@/lib/whatsapp-tag";

type Db = SupabaseClient<Database>;

/**
 * Di quale cliente è un numero WhatsApp? In ordine:
 *  1. la chat è già stata collegata a un cliente (anche a mano);
 *  2. è il telefono del cliente in anagrafica;
 *  3. è tra gli altri telefoni scritti nelle note del cliente (es. «Altri telefoni (da TeamSystem)»);
 *  4. il nome del contatto contiene il tag dello studio (es. «2438ss /ABOELNAGA…»): un solo cliente con quel tag,
 *     oppure, se il tag è di più familiari, quello il cui cognome compare nel nome del contatto.
 */
export async function trovaClientePerWhatsapp(
  db: Db,
  officeId: string,
  telefono: string,
  nomeProfilo: string | null,
): Promise<{ id: string; come: "chat" | "telefono" | "note" | "tag" } | null> {
  const { data: gia } = await db
    .from("whatsapp_messages")
    .select("client_id")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .not("client_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (gia?.client_id) return { id: gia.client_id, come: "chat" };

  const vivi = () => db.from("clients").select("id, cognome").eq("office_id", officeId).is("eliminato_at", null);
  const { data: perTelefono } = await vivi().eq("telefono", telefono).order("created_at").limit(1).maybeSingle();
  if (perTelefono) return { id: perTelefono.id, come: "telefono" };

  if (telefono.length >= 8) {
    const { data: perNote } = await vivi().ilike("note_generali", `%${telefono}%`).limit(2);
    if (perNote?.length === 1) return { id: perNote[0].id, come: "note" };
  }

  for (const tag of tagDalNome(nomeProfilo)) {
    const { data: conTag } = await vivi().contains("tags", [tag]).limit(10);
    if (!conTag?.length) continue;
    if (conTag.length === 1) return { id: conTag[0].id, come: "tag" };
    const conCognome = conTag.filter((c) => cognomeNelNome(c.cognome, nomeProfilo));
    if (conCognome.length === 1) return { id: conCognome[0].id, come: "tag" };
  }
  return null;
}

/**
 * Collega tutta la chat di un numero a un cliente: messaggi senza cliente e foto/documenti rimasti in sospeso
 * (che diventano documenti del cliente). Restituisce gli id dei nuovi documenti, da far leggere all'AI.
 */
export async function collegaChatAlCliente(db: Db, officeId: string, telefono: string, clientId: string): Promise<string[]> {
  const { data: orfani } = await db
    .from("whatsapp_messages")
    .select("id, media_path, media_mime")
    .eq("office_id", officeId)
    .eq("telefono", telefono)
    .is("client_id", null);
  if (!orfani?.length) return [];
  const { data: cartellaWa } = await db.from("folders").select("id").eq("client_id", clientId).ilike("nome", "whatsapp").is("parent_id", null).maybeSingle();
  const nuovi: string[] = [];
  for (const m of orfani) {
    let documentId: string | null = null;
    if (m.media_path) {
      const nome = m.media_path
        .split("/")
        .pop()!
        .replace(/^[0-9a-f-]{36}-/, "");
      const percorso = percorsoStorage(officeId, clientId, nome);
      const mv = await db.storage.from(BUCKET).move(m.media_path, percorso);
      if (!mv.error) {
        const { data: doc } = await db
          .from("documents")
          .insert({
            client_id: clientId,
            office_id: officeId,
            folder_id: cartellaWa?.id ?? null,
            nome,
            storage_path: percorso,
            mime_type: m.media_mime,
            origine: "whatsapp",
          })
          .select("id")
          .single();
        documentId = doc?.id ?? null;
        if (documentId) nuovi.push(documentId);
      }
    }
    await db
      .from("whatsapp_messages")
      .update({ client_id: clientId, ...(documentId ? { document_id: documentId, media_path: null } : {}) })
      .eq("id", m.id);
  }
  return nuovi;
}

/** Chat ancora senza cliente: si prova a riconoscerle (tag nel nome, altri telefoni nelle note) e a collegarle. */
export async function collegaChatSenzaCliente(db: Db, officeId: string) {
  // chat con un tag dello studio nel nome (di qualsiasi data) e quelle dell'ultimo mese: le altre sono numeri mai riconosciuti
  const base = () => db.from("conversazioni_wa").select("telefono, nome_profilo").eq("office_id", officeId).is("client_id", null);
  const [{ data: conTag }, { data: recenti }] = await Promise.all([
    base().filter("nome_profilo", "match", "[0-9]{2,5} ?[A-Za-z]{1,3}").limit(300),
    base()
      .gte("ultimo_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order("ultimo_at", { ascending: false })
      .limit(100),
  ]);
  const chat = [...new Map([...(conTag ?? []), ...(recenti ?? [])].map((c) => [c.telefono, c])).values()];
  const documenti: string[] = [];
  let collegate = 0;
  for (const c of chat) {
    const trovato = await trovaClientePerWhatsapp(db, officeId, c.telefono, c.nome_profilo);
    if (!trovato) continue;
    documenti.push(...(await collegaChatAlCliente(db, officeId, c.telefono, trovato.id)));
    collegate++;
  }
  return { collegate, documenti };
}

const MINUTI_TRA_GIRI = Number(process.env.WHATSAPP_COLLEGA_MINUTI ?? 10);
const ultimoGiro = new Map<string, number>();

/** Come collegaChatSenzaCliente, al massimo ogni 10 minuti per sede; i documenti collegati vengono poi smistati. */
export async function collegaChatSenzaClienteOgni(officeId: string) {
  if (Date.now() - (ultimoGiro.get(officeId) ?? 0) < MINUTI_TRA_GIRI * 60_000) return null;
  ultimoGiro.set(officeId, Date.now());
  const db = createAdminClient();
  const r = await collegaChatSenzaCliente(db, officeId);
  for (const id of r.documenti)
    await analizzaDocumento(db, id, { sposta: true, rinomina: true, smista: true }).catch((e) => console.error("[whatsapp] smistamento", e));
  return r;
}

export type ClienteAltraSede = { id: string; nome: string; cognome: string; office_id: string; sede: string };

/** La chat non è di un cliente di questa sede: è di un cliente registrato in un'altra sede? (stessi indizi) */
export async function trovaInAltreSedi(db: Db, officeId: string, telefono: string, nomeProfilo: string | null): Promise<ClienteAltraSede | null> {
  const altri = () => db.from("clients").select("id, nome, cognome, office_id, offices(nome)").neq("office_id", officeId).is("eliminato_at", null);
  const risultato = (c: { id: string; nome: string; cognome: string; office_id: string; offices: { nome: string } | null }) => ({
    id: c.id,
    nome: c.nome,
    cognome: c.cognome,
    office_id: c.office_id,
    sede: c.offices?.nome ?? "",
  });
  const { data: perTelefono } = await altri().eq("telefono", telefono).limit(2);
  if (perTelefono?.length === 1) return risultato(perTelefono[0]);
  if (telefono.length >= 8) {
    const { data: perNote } = await altri().ilike("note_generali", `%${telefono}%`).limit(2);
    if (perNote?.length === 1) return risultato(perNote[0]);
  }
  for (const tag of tagDalNome(nomeProfilo)) {
    const { data: conTag } = await altri().contains("tags", [tag]).limit(10);
    if (!conTag?.length) continue;
    if (conTag.length === 1) return risultato(conTag[0]);
    const conCognome = conTag.filter((c) => cognomeNelNome(c.cognome, nomeProfilo));
    if (conCognome.length === 1) return risultato(conCognome[0]);
  }
  return null;
}
