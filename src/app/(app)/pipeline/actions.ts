"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { normalizzaTelefono } from "@/lib/telefono";
import { aggiornaConVersione } from "@/lib/concorrenza";
import { FASI, type Fase } from "@/lib/pipeline";

type Esito = { errore?: string; ok?: string; conflitto?: boolean } | null;
const t = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const FASI_VALIDE = new Set(FASI.map((x) => x.id));

const ETICHETTE: Record<string, string> = {
  client_id: "Cliente",
  nominativo: "Nominativo",
  telefono: "Telefono",
  servizio: "Servizio richiesto",
  canale: "Come ci ha conosciuto",
  prossimo_contatto: "Da richiamare il",
  assegnato_a: "Assegnato a",
  valore: "Valore stimato",
  note: "Note",
};

function datiScheda(f: FormData) {
  const valore = t(f, "valore");
  return {
    client_id: t(f, "client_id"),
    nominativo: t(f, "nominativo"),
    telefono: normalizzaTelefono(t(f, "telefono")),
    servizio: t(f, "servizio"),
    canale: t(f, "canale"),
    prossimo_contatto: t(f, "prossimo_contatto"),
    assegnato_a: t(f, "assegnato_a"),
    valore: valore ? Number(valore.replace(",", ".")) : null,
    note: t(f, "note"),
  };
}

export async function salvaScheda(_: Esito, f: FormData): Promise<Esito> {
  const p = await richiediProfilo();
  const supabase = await createClient();
  const id = t(f, "id");
  const dati = datiScheda(f);
  if (!dati.client_id && !dati.nominativo && !dati.telefono) return { errore: "Scegli un cliente oppure scrivi nome o telefono" };
  if (dati.valore !== null && (Number.isNaN(dati.valore) || dati.valore < 0)) return { errore: "Valore non valido" };
  if (id) {
    const r = await aggiornaConVersione({ db: supabase, tabella: "opportunita", id, dati, f, calcolaOriginale: datiScheda, etichette: ETICHETTE });
    if (r.errore) return { errore: r.errore, conflitto: r.conflitto };
  } else {
    const fase = (t(f, "fase") ?? "nuovo") as Fase;
    const officeId = p.ruolo === "admin_rete" ? (t(f, "office_id") ?? p.office_id) : p.office_id;
    const { error } = await supabase.from("opportunita").insert({ ...dati, fase: FASI_VALIDE.has(fase) ? fase : "nuovo", office_id: officeId!, assegnato_a: dati.assegnato_a ?? p.id });
    if (error) return { errore: "Salvataggio non riuscito: " + error.message };
  }
  revalidatePath("/pipeline");
  return { ok: "Scheda salvata" };
}

/** Sposta la scheda in un'altra colonna (trascinandola o dal menu). */
export async function spostaScheda(id: string, fase: Fase, extra: { prossimo_contatto?: string | null; motivo_perso?: string | null } = {}) {
  await richiediProfilo();
  if (!FASI_VALIDE.has(fase)) return { errore: "Colonna non valida" };
  if (fase === "da_richiamare" && !extra.prossimo_contatto) return { errore: "Indica quando richiamare" };
  if (fase === "perso" && !extra.motivo_perso?.trim()) return { errore: "Indica il motivo" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("opportunita")
    .update({
      fase,
      ...(fase === "da_richiamare" ? { prossimo_contatto: extra.prossimo_contatto } : {}),
      ...(fase === "perso" ? { motivo_perso: extra.motivo_perso!.trim().slice(0, 200) } : {}),
    })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return { errore: "Spostamento non riuscito" };
  revalidatePath("/pipeline");
  revalidatePath("/", "layout");
  return { ok: "Spostata" };
}

export async function eliminaScheda(id: string) {
  await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase.from("opportunita").delete().eq("id", id).select("id");
  if (!data?.length) return { errore: "Eliminazione non riuscita" };
  revalidatePath("/pipeline");
  return { ok: "Scheda eliminata" };
}
