import { richiediProfilo, ETICHETTE_RUOLO } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/sidebar";
import { oggiRoma } from "@/lib/tempo";
import { importazioneAttiva } from "@/lib/impostazioni";
import { istanteFa } from "@/lib/format";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const oggi = oggiRoma();
  // i numeri del menu arrivano tutti insieme
  const [{ count }, { count: scadute }, { count: pipelineRitardo }, importazione] = await Promise.all([
    // conversazioni (non singoli messaggi) che aspettano un operatore
    supabase.from("conversazioni_whatsapp").select("telefono", { count: "exact", head: true }).gt("da_gestire", 0),
    supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("stato", "da_fare")
      .lte("scadenza", oggi)
      .or(`assegnato_a.eq.${profilo.id},assegnato_a.is.null`),
    // schede della pipeline da gestire subito (stesse regole del semaforo in /pipeline)
    supabase
      .from("opportunita")
      .select("id", { count: "exact", head: true })
      .or(
        `and(fase.eq.da_richiamare,prossimo_contatto.lt.${oggi}),and(fase.eq.da_richiamare,prossimo_contatto.is.null),and(fase.eq.nuovo,fase_dal.lt.${istanteFa(1)}),and(fase.eq.consulenza_fatta,fase_dal.lt.${istanteFa(10)})`,
      ),
    profilo.ruolo === "admin_rete" ? importazioneAttiva(supabase) : Promise.resolve(false),
  ]);
  const nomeStudio = process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO";

  return (
    <div className="min-h-screen lg:flex">
      <Sidebar
        nomeStudio={nomeStudio}
        utente={profilo.nome_completo || profilo.email || ""}
        ruolo={ETICHETTE_RUOLO[profilo.ruolo]}
        sede={profilo.ruolo === "admin_rete" ? "Tutte le sedi" : (profilo.sede_nome ?? "")}
        ruoloCodice={profilo.ruolo}
        whatsappDaGestire={count ?? 0}
        attivitaScadute={scadute ?? 0}
        pipelineRitardo={pipelineRitardo ?? 0}
        mostraImportazione={importazione}
      />
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
