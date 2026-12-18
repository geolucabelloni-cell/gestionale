import { createClient } from "@/lib/supabase/server";
import { tutteLeRighe } from "@/lib/tutte-le-righe";
import { richiediProfilo, sediDaProporre } from "@/lib/auth";
import { operatoriVisibili } from "@/lib/agenda";
import { oggiRoma, romaToISO } from "@/lib/tempo";
import { giorniDa, istanteFa } from "@/lib/format";
import { formattaTelefono } from "@/lib/telefono";
import { FASI_APERTE, semaforo, type Fase } from "@/lib/pipeline";
import { Bacheca, type Scheda } from "./bacheca";

const SELECT = "*, clients(id, nome, cognome, telefono), profiles!opportunita_assegnato_a_fkey(nome_completo)";

export default async function PipelinePage({ searchParams }: PageProps<"/pipeline">) {
  const sp = await searchParams;
  const profilo = await richiediProfilo();
  const solo = sp.chi === "mie" ? "mie" : "tutte";
  const supabase = await createClient();
  const oggi = oggiRoma();
  const da30 = istanteFa(30);
  const inizioMese = romaToISO(`${oggi.slice(0, 7)}-01`, "00:00");

  let aperte = supabase.from("opportunita").select(SELECT).in("fase", FASI_APERTE).order("fase_dal");
  let chiuse = supabase
    .from("opportunita")
    .select(SELECT)
    .in("fase", ["pratica_aperta", "perso"])
    .gte("chiusa_at", da30)
    .order("chiusa_at", { ascending: false });
  if (solo === "mie") {
    aperte = aperte.eq("assegnato_a", profilo.id);
    chiuse = chiuse.eq("assegnato_a", profilo.id);
  }
  const [{ data: a }, { data: c }, { data: passaggi }, operatori, sedi] = await Promise.all([
    aperte,
    chiuse,
    tutteLeRighe((da, fino) => supabase.from("opportunita_storico").select("a").gte("created_at", inizioMese).order("id").range(da, fino)).then((data) => ({
      data,
    })),
    operatoriVisibili(supabase),
    profilo.ruolo === "admin_rete"
      ? supabase
          .from("offices")
          .select("id, nome")
          .order("nome")
          .then((r) => r.data ?? [])
      : Promise.resolve(sediDaProporre(profilo)),
  ]);

  const schede: Scheda[] = [...(a ?? []), ...(c ?? [])].map((o) => {
    const giorniNellaFase = giorniDa(o.fase_dal);
    const cli = o.clients as { id: string; nome: string; cognome: string; telefono: string | null } | null;
    return {
      id: o.id,
      versione: o.updated_at,
      fase: o.fase as Fase,
      nome: cli ? `${cli.cognome} ${cli.nome}` : o.nominativo || (o.telefono ? formattaTelefono(o.telefono) : "Senza nome"),
      cliente: cli ? { id: cli.id, nome: cli.nome, cognome: cli.cognome } : null,
      nominativo: o.nominativo,
      telefono: o.telefono ?? cli?.telefono ?? null,
      servizio: o.servizio,
      canale: o.canale,
      prossimo_contatto: o.prossimo_contatto,
      assegnato_a: o.assegnato_a,
      assegnatoNome: (o.profiles as { nome_completo: string | null } | null)?.nome_completo ?? null,
      valore: o.valore,
      motivo_perso: o.motivo_perso,
      note: o.note,
      origine: o.origine,
      giorniNellaFase,
      semaforo: semaforo({ fase: o.fase as Fase, prossimo_contatto: o.prossimo_contatto, giorniNellaFase }, oggi),
    };
  });

  // i numeri del mese, dai passaggi registrati
  const conta = (f: Fase) => (passaggi ?? []).filter((x) => x.a === f).length;
  const mese = { nuovi: conta("nuovo"), consulenze: conta("consulenza_fatta"), pratiche: conta("pratica_aperta"), persi: conta("perso") };

  return <Bacheca schede={schede} operatori={operatori} sedi={sedi} oggi={oggi} solo={solo} mese={mese} />;
}
