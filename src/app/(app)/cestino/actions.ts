"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";

export async function ripristinaDaCestino(tipo: "cliente" | "pratica" | "documento", id: string, clientId: string): Promise<{ errore?: string; ok?: string }> {
  await richiediProfilo();
  const supabase = await createClient();
  const { error } =
    tipo === "cliente"
      ? await supabase.rpc("ripristina_cliente", { cliente: id })
      : tipo === "pratica"
        ? await supabase.rpc("ripristina_pratica", { pratica: id })
        : await supabase.rpc("ripristina_documento", { documento: id });
  if (error) return { errore: error.message.includes("titolare") ? error.message : "Ripristino non riuscito" };
  revalidatePath("/cestino");
  revalidatePath("/clienti");
  revalidatePath(`/clienti/${clientId}`);
  return { ok: "Ripristinato" };
}
