import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clienteAltraSedePec } from "@/lib/pec/elabora";
import { richiediProfilo } from "@/lib/auth";
import { data as fmtData } from "@/lib/format";
import { oggiRoma } from "@/lib/tempo";
import { SELECT_PEC, statiConsegna, TIPI_RICEVUTA } from "@/lib/pec/vista";
import { ElencoPec } from "@/components/pec/elenco";
import { AzioniSollecito, ControllaOra, RiprovaAbbinamento } from "@/components/pec/azioni";

export const maxDuration = 300; // «Riprova l'abbinamento» con molte PEC

const VISTE = [
  { id: "da_smistare", label: "Da smistare" },
  { id: "arrivate", label: "Arrivate" },
  { id: "inviate", label: "Inviate" },
  { id: "solleciti", label: "Solleciti" },
] as const;
type Vista = (typeof VISTE)[number]["id"];

export default async function PecPage({ searchParams }: PageProps<"/pec">) {
  const sp = await searchParams;
  const vista: Vista = VISTE.some((v) => v.id === sp.vista) ? (sp.vista as Vista) : "da_smistare";
  const profilo = await richiediProfilo();
  const supabase = await createClient();
  const oggi = oggiRoma();
  const ricevute = `(${TIPI_RICEVUTA.map((t) => `"${t}"`).join(",")})`;

  const [{ data: sedi }, { count: daSmistare }, { count: sollecitiDovuti }] = await Promise.all([
    supabase.from("offices").select("id, nome, pec_indirizzo, pec_ultimo_controllo, pec_errore").order("nome"),
    supabase.from("pec_messaggi").select("id", { count: "exact", head: true }).eq("smistamento", "da_smistare"),
    supabase.from("pec_solleciti").select("id", { count: "exact", head: true }).eq("attivo", true).lte("prossimo_invio", oggi),
  ]);
  const sede = (sedi ?? []).find((s) => s.id === profilo.office_id && s.pec_indirizzo) ?? (sedi ?? []).find((s) => s.pec_indirizzo) ?? sedi?.[0];
  const configurata = (sedi ?? []).some((s) => s.pec_indirizzo);

  let messaggi: Parameters<typeof ElencoPec>[0]["messaggi"] = [];
  let solleciti: {
    id: string;
    client_id: string;
    case_id: string | null;
    destinatario: string;
    oggetto: string;
    prossimo_invio: string;
    intervallo_giorni: number;
    modalita: string;
    attivo: boolean;
    motivo_stop: string | null;
    invii: number;
    ultimo_invio: string | null;
  }[] = [];
  if (vista === "solleciti") {
    const { data } = await supabase
      .from("pec_solleciti")
      .select("id, client_id, case_id, destinatario, oggetto, prossimo_invio, intervallo_giorni, modalita, attivo, motivo_stop, invii, ultimo_invio")
      .order("attivo", { ascending: false })
      .order("prossimo_invio")
      .limit(300);
    solleciti = data ?? [];
  } else {
    let q = supabase.from("pec_messaggi").select(SELECT_PEC).order("data", { ascending: false }).limit(150);
    if (vista === "da_smistare") q = q.eq("smistamento", "da_smistare");
    else if (vista === "arrivate") q = q.eq("direzione", "in").not("tipo", "in", ricevute);
    else q = q.eq("direzione", "out");
    messaggi = (await q).data ?? [];
  }

  const idClienti = [...new Set([...messaggi.map((m) => m.client_id), ...solleciti.map((s) => s.client_id)].filter(Boolean))] as string[];
  const idPratiche = [...new Set([...messaggi.map((m) => m.case_id), ...solleciti.map((s) => s.case_id)].filter(Boolean))] as string[];
  const [{ data: clienti }, { data: pratiche }, stati] = await Promise.all([
    idClienti.length
      ? supabase.from("clients").select("id, nome, cognome").in("id", idClienti)
      : Promise.resolve({ data: [] as { id: string; nome: string; cognome: string }[] }),
    idPratiche.length ? supabase.from("cases").select("id, tipo").in("id", idPratiche) : Promise.resolve({ data: [] as { id: string; tipo: string }[] }),
    vista === "inviate"
      ? statiConsegna(
          supabase,
          messaggi.map((m) => m.message_id),
        )
      : Promise.resolve(undefined),
  ]);
  const mappaClienti = new Map((clienti ?? []).map((c) => [c.id, c]));
  // PEC da smistare di clienti registrati in un'altra sede (le prime 30): avviso, e il cliente proposto se l'utente vede entrambe le sedi
  const altreSedi = new Map<string, { sede: string; cliente: { id: string; nome: string; cognome: string } | null }>();
  if (vista === "da_smistare") {
    const admin = createAdminClient();
    const visibili = new Set(profilo.ruolo === "admin_rete" ? [] : profilo.sedi.map((s) => s.id));
    await Promise.all(
      messaggi
        .filter((m) => !m.client_id)
        .slice(0, 30)
        .map(async (m) => {
          const c = await clienteAltraSedePec(admin, m.office_id, m.oggetto ?? "", m.testo ?? "").catch(() => null);
          if (c) altreSedi.set(m.id, { sede: c.sede, cliente: profilo.ruolo === "admin_rete" || visibili.has(c.office_id) ? c : null });
        }),
    );
  }
  const mappaPratiche = new Map((pratiche ?? []).map((p) => [p.id, p.tipo]));
  const conta: Partial<Record<Vista, number>> = { da_smistare: daSmistare ?? 0, solleciti: sollecitiDovuti ?? 0 };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">PEC</h1>
          <p className="text-sm text-slate-500">
            {sede?.pec_indirizzo ? (
              <>
                Casella {sede.pec_indirizzo}
                {sede.pec_ultimo_controllo &&
                  ` · controllata ${new Date(sede.pec_ultimo_controllo).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" })}`}
              </>
            ) : (
              "Le PEC arrivate vengono lette, collegate alla pratica giusta e i solleciti partono alla scadenza."
            )}
          </p>
        </div>
        {configurata && <ControllaOra />}
      </div>

      {!configurata && (
        <div className="card border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Casella PEC non ancora collegata.{" "}
          {profilo.ruolo !== "operatore" ? (
            <Link href="/impostazioni#pec" className="font-medium underline">
              Inserisci indirizzo e password in Impostazioni sede → PEC
            </Link>
          ) : (
            "Chiedi al titolare di collegarla in Impostazioni sede."
          )}
        </div>
      )}
      {sede?.pec_errore && <div className="card border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">Ultimo controllo non riuscito: {sede.pec_errore}</div>}

      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {VISTE.map((v) => (
          <Link
            key={v.id}
            href={v.id === "da_smistare" ? "/pec" : `/pec?vista=${v.id}`}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap ${vista === v.id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {v.label}
            {!!conta[v.id] && <span className="ml-1.5 badge bg-red-500 text-white">{conta[v.id]}</span>}
          </Link>
        ))}
      </nav>

      {vista === "da_smistare" && (
        <>
          <p className="text-sm text-slate-500">
            PEC che non è stato possibile collegare con certezza a un cliente: scegli cliente e pratica. Allegati e nota nel diario vengono creati in
            automatico.
          </p>
          <RiprovaAbbinamento ciSonoPec={messaggi.length > 0} />
          <ElencoPec messaggi={messaggi} clienti={mappaClienti} pratiche={mappaPratiche} vuoto="Nessuna PEC da smistare. 🎉" smista altreSedi={altreSedi} />
        </>
      )}
      {vista === "arrivate" && <ElencoPec messaggi={messaggi} clienti={mappaClienti} pratiche={mappaPratiche} vuoto="Nessuna PEC arrivata." />}
      {vista === "inviate" && <ElencoPec messaggi={messaggi} stati={stati} clienti={mappaClienti} pratiche={mappaPratiche} vuoto="Nessuna PEC inviata." />}
      {vista === "solleciti" && (
        <>
          <p className="text-sm text-slate-500">
            I solleciti si creano dalla pratica del cliente (sezione «PEC»). Si fermano da soli quando arriva una risposta.
          </p>
          {!solleciti.length ? (
            <p className="card px-4 py-8 text-center text-sm text-slate-500">Nessun sollecito programmato.</p>
          ) : (
            <ul className="card divide-y divide-slate-100" aria-label="Solleciti">
              {solleciti.map((s) => {
                const c = mappaClienti.get(s.client_id);
                const dovuto = s.attivo && s.prossimo_invio <= oggi;
                return (
                  <li key={s.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${s.attivo ? "" : "opacity-60"}`}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/clienti/${s.client_id}?tab=pratiche&pratica=${s.case_id ?? "generale"}&sez=pec`}
                          className="font-medium text-brand-700 hover:underline"
                        >
                          {c ? `${c.cognome} ${c.nome}` : "Cliente"}
                          {s.case_id && mappaPratiche.get(s.case_id) ? ` · ${mappaPratiche.get(s.case_id)}` : ""}
                        </Link>
                        {dovuto && <span className="badge bg-red-100 text-red-700">da inviare</span>}
                        <span className={`badge ${s.modalita === "automatico" ? "bg-violet-50 text-violet-700" : "bg-slate-100 text-slate-600"}`}>
                          {s.modalita === "automatico" ? "automatico" : "con conferma"}
                        </span>
                      </div>
                      <div className="truncate text-sm text-slate-600">{s.oggetto}</div>
                      <div className="text-xs text-slate-500">
                        A {s.destinatario} · ogni {s.intervallo_giorni} giorni · {s.invii} inviati{s.ultimo_invio && ` (ultimo ${fmtData(s.ultimo_invio)})`}
                        {s.attivo ? ` · prossimo ${fmtData(s.prossimo_invio)}` : ` · fermo: ${s.motivo_stop ?? ""}`}
                      </div>
                    </div>
                    <AzioniSollecito id={s.id} attivo={s.attivo} destinatario={s.destinatario} />
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
