"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mfaOk } from "@/lib/doppio-controllo";

export async function accedi(_: unknown, formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { errore: "Email o password non corretti" };
  // doppio controllo attivo (o obbligatorio): prima il codice dell'app
  redirect((await mfaOk(supabase)) ? "/" : "/verifica");
}
