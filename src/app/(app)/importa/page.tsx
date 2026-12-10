import { notFound } from "next/navigation";
import { richiediRuolo } from "@/lib/auth";
import { importazioneAttiva } from "@/lib/impostazioni";
import { createClient } from "@/lib/supabase/server";
import { aiDisponibile } from "@/lib/ai/claude";
import { Importatore } from "./importatore";
import { ImportaBackup } from "./importa-backup";
import { SvuotaSede } from "./svuota-sede";

export const maxDuration = 300; // svuotamento della sede e importazioni lunghe

export default async function ImportaPage() {
  const p = await richiediRuolo("admin_rete");
  const supabase = await createClient();
  if (!(await importazioneAttiva(supabase))) notFound();
  const { data: sedi } = await supabase.from("offices").select("id, nome").order("nome");
  const ordinate = (sedi ?? []).sort((a, b) => (a.id === p.office_id ? -1 : b.id === p.office_id ? 1 : 0));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Importa da TeamSystem</h1>
        <p className="text-sm text-slate-500">
          Carica il file ZIP del backup di TeamSystem: clienti, pratiche, diario, impegni, pagamenti e documenti vengono importati ciascuno al suo posto.
        </p>
      </div>
      <SvuotaSede sedi={ordinate} />
      <ImportaBackup sedi={ordinate} aiAttiva={aiDisponibile()} />
      <details className="card p-5">
        <summary className="cursor-pointer text-sm font-medium text-slate-500">
          Avanzato: importa singoli file CSV (anagrafiche o note) con colonne da abbinare
        </summary>
        <div className="mt-4">
          <Importatore sedi={ordinate} aiAttiva={aiDisponibile()} />
        </div>
      </details>
    </div>
  );
}
