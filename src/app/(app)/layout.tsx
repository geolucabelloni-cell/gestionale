import { richiediProfilo, ETICHETTE_RUOLO } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/sidebar";
import { UscitaInattivita } from "@/components/uscita-inattivita";
import { oggiRoma } from "@/lib/tempo";
import { importazioneAttiva } from "@/lib/impostazioni";
import { istanteFa } from "@/lib/format";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recuperaCallbell } from "@/lib/callbell-recupero";
import { collegaChatSenzaClienteOgni } from "@/lib/whatsapp-clienti";
import { controllaPec } from "@/lib/pec/elabora";
import { inviaAutomatici } from "@/lib/pec/solleciti";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const oggi = oggiRoma();
  // i numeri del menu arrivano tutti insieme
  const [{ count }, { count: scadute }, { count: pipelineRitardo }, importazione, { count: pecDaSmistare }, { count: sollecitiDovuti }] = await Promise.all([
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
    supabase.from("pec_messaggi").select("id", { count: "exact", head: true }).eq("smistamento", "da_smistare"),
    supabase.from("pec_solleciti").select("id", { count: "exact", head: true }).eq("attivo", true).eq("modalita", "conferma").lte("prossimo_invio", oggi),
  ]);
  // PEC: controllo delle caselle dopo la risposta (al massimo ogni 10 minuti per sede, chiunque apra il gestionale).
  // Ognuno fa controllare la casella della propria sede; la sede centrale quelle di tutte le sedi.
  // sedi dell'utente (collaboratori su più sedi: tutte)
  const sediUtente = profilo.sedi.length ? profilo.sedi.map((s) => s.id) : ["00000000-0000-0000-0000-000000000000"];
  after(async () => {
    const admin = createAdminClient();
    let q = admin.from("offices").select("id, pec_indirizzo").not("pec_indirizzo", "is", null);
    if (profilo.ruolo !== "admin_rete") q = q.in("id", sediUtente);
    for (const sede of (await q).data ?? [])
      await controllaPec(admin, sede.id, { inviaAutomatici: inviaAutomatici(admin, sede.id, sede.pec_indirizzo) }).catch((e) => console.error("[pec]", e));
    // chat WhatsApp ancora senza cliente: riconosciute dal tag nel nome del contatto o dagli altri telefoni (ogni 10 minuti)
    let qw = admin.from("offices").select("id");
    if (profilo.ruolo !== "admin_rete") qw = qw.in("id", sediUtente);
    for (const sede of (await qw).data ?? []) await collegaChatSenzaClienteOgni(sede.id).catch((e) => console.error("[whatsapp] collega chat", e));
    // WhatsApp via Callbell: recupero dei messaggi che il webhook non ha consegnato (al massimo ogni 5 minuti)
    let qc = admin.from("offices").select("id").eq("wa_provider", "callbell");
    if (profilo.ruolo !== "admin_rete") qc = qc.in("id", sediUtente);
    for (const sede of (await qc).data ?? []) await recuperaCallbell(sede.id).catch((e) => console.error("[callbell] recupero", e));
  });
  const nomeStudio = process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO";

  return (
    <div className="min-h-screen lg:flex">
      <Sidebar
        nomeStudio={nomeStudio}
        utente={profilo.nome_completo || profilo.email || ""}
        ruolo={ETICHETTE_RUOLO[profilo.ruolo]}
        sede={profilo.ruolo === "admin_rete" ? "Tutte le sedi" : (profilo.sede_nome ?? "")}
        sedi={profilo.sedi}
        sedeAttiva={profilo.office_id}
        ruoloCodice={profilo.ruolo}
        whatsappDaGestire={count ?? 0}
        attivitaScadute={scadute ?? 0}
        pipelineRitardo={pipelineRitardo ?? 0}
        pecDaGestire={(pecDaSmistare ?? 0) + (sollecitiDovuti ?? 0)}
        mostraImportazione={importazione}
      />
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      <UscitaInattivita />
    </div>
  );
}
