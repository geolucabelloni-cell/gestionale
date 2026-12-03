import Link from "next/link";
import { Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { richiediProfilo } from "@/lib/auth";
import { dataOra } from "@/lib/format";
import { PulsanteRipristina } from "./ripristina";

const TITOLI: Record<string, string> = { cliente: "Clienti", pratica: "Pratiche", documento: "Documenti" };

export default async function CestinoPage() {
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const { data } = await supabase.rpc("cestino_elenco");
  const voci = data ?? [];
  const puoClienti = profilo.ruolo !== "operatore";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Trash2 size={24} className="text-slate-400" /> Cestino
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Clienti, pratiche e documenti eliminati restano qui per 30 giorni, poi vengono cancellati definitivamente. Un cliente nel cestino porta con sé
          diario, pratiche, documenti, pagamenti e appuntamenti: ripristinandolo torna tutto com&apos;era.
        </p>
      </div>
      {voci.length === 0 && <p className="card p-8 text-center text-sm text-slate-500">Il cestino è vuoto.</p>}
      {["cliente", "pratica", "documento"].map((tipo) => {
        const righe = voci.filter((v) => v.tipo === tipo);
        if (!righe.length) return null;
        return (
          <section key={tipo} className="space-y-2">
            <h2 className="text-lg font-semibold">
              {TITOLI[tipo]} ({righe.length})
            </h2>
            <div className="card divide-y divide-slate-100">
              {righe.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {tipo === "cliente" ? v.cliente_nome : v.descrizione}
                      {tipo !== "cliente" && (
                        <span className="font-normal text-slate-500">
                          {" "}
                          · <Link className="hover:underline" href={`/clienti/${v.client_id}`}>{v.cliente_nome}</Link>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">
                      Eliminato il {dataOra(v.eliminato_at)}
                      {v.eliminato_da_nome && ` da ${v.eliminato_da_nome}`} · cancellazione definitiva tra {v.giorni_rimasti} giorni
                    </div>
                  </div>
                  {(tipo !== "cliente" || puoClienti) && <PulsanteRipristina tipo={tipo as "cliente" | "pratica" | "documento"} id={v.id} clientId={v.client_id} />}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
