import { createClient } from "@/lib/supabase/server";
import { data as fmtData } from "@/lib/format";
import { oggiRoma } from "@/lib/tempo";
import { SELECT_PEC, statiConsegna, TIPI_RICEVUTA } from "@/lib/pec/vista";
import { ElencoPec } from "./elenco";
import { AzioniSollecito, FormSollecito } from "./azioni";
import { ScriviPec } from "./scrivi-pec";

/** Sezione «PEC» di una pratica (o di «Generale»): messaggi, stato delle consegne, solleciti periodici. */
export async function PecPratica({
  cliente,
  caseId,
  nomePratica,
  documenti,
}: {
  cliente: { id: string; nome: string; cognome: string };
  caseId: string | null;
  nomePratica: string;
  documenti: { id: string; nome: string }[];
}) {
  const supabase = await createClient();
  const ricevute = `(${TIPI_RICEVUTA.map((t) => `"${t}"`).join(",")})`;
  let qm = supabase
    .from("pec_messaggi")
    .select(SELECT_PEC)
    .eq("client_id", cliente.id)
    .not("tipo", "in", ricevute)
    .order("data", { ascending: false })
    .limit(100);
  let qs = supabase.from("pec_solleciti").select("*").eq("client_id", cliente.id).order("created_at", { ascending: false });
  qm = caseId ? qm.eq("case_id", caseId) : qm.is("case_id", null);
  qs = caseId ? qs.eq("case_id", caseId) : qs.is("case_id", null);
  const [{ data: messaggi }, { data: solleciti }] = await Promise.all([qm, qs]);
  const lista = messaggi ?? [];
  const stati = await statiConsegna(
    supabase,
    lista.filter((m) => m.direzione === "out").map((m) => m.message_id),
  );
  const oggi = oggiRoma();

  // nuovo sollecito: si parte dall'ultima PEC inviata per questa pratica (stesso ufficio, stesso testo)
  const ultimaInviata = lista.find((m) => m.direzione === "out");
  const nominativo = `${cliente.cognome} ${cliente.nome}`.toUpperCase();
  const iniziale = {
    destinatario: ultimaInviata?.destinatari[0] ?? "",
    oggetto: ultimaInviata?.oggetto ?? `SOLLECITO - ${nominativo}${caseId ? ` - ${nomePratica}` : ""}`,
    testo:
      ultimaInviata?.testo?.trim() ??
      `Spett.le Ufficio,\n\ncon la presente si sollecita la definizione della pratica relativa a ${cliente.nome} ${cliente.cognome}${caseId ? ` (${nomePratica})` : ""}, ad oggi ancora in attesa di riscontro.\n\nSi resta in attesa di cortese riscontro.\n\nDistinti saluti`,
    allegati: [] as string[],
    intervallo_giorni: 21,
    modalita: "conferma",
  };

  return (
    <div className="space-y-5">
      <ScriviPec clientId={cliente.id} caseId={caseId} documenti={documenti} />
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Solleciti periodici</h3>
          <FormSollecito clientId={cliente.id} caseId={caseId} iniziale={iniziale} documenti={documenti} />
        </div>
        {!solleciti?.length ? (
          <p className="text-sm text-slate-500">Nessun sollecito programmato per {caseId ? "questa pratica" : "questo cliente"}.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200" aria-label="Solleciti della pratica">
            {solleciti.map((s) => (
              <li key={s.id} className={`space-y-1.5 px-3 py-2.5 ${s.attivo ? "" : "opacity-60"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.oggetto}</span>
                  {s.attivo && s.prossimo_invio <= oggi && <span className="badge bg-red-100 text-red-700">da inviare</span>}
                  <span className={`badge ${s.modalita === "automatico" ? "bg-violet-50 text-violet-700" : "bg-slate-100 text-slate-600"}`}>
                    {s.modalita === "automatico" ? "automatico" : "con conferma"}
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  A {s.destinatario} · ogni {s.intervallo_giorni} giorni · {s.invii} inviati{s.ultimo_invio && ` (ultimo ${fmtData(s.ultimo_invio)})`}
                  {s.attivo ? ` · prossimo ${fmtData(s.prossimo_invio)}` : ` · fermo: ${s.motivo_stop ?? ""}`}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <AzioniSollecito id={s.id} attivo={s.attivo} destinatario={s.destinatario} />
                  <FormSollecito
                    clientId={cliente.id}
                    caseId={caseId}
                    documenti={documenti}
                    etichetta="modifica"
                    iniziale={{
                      id: s.id,
                      destinatario: s.destinatario,
                      oggetto: s.oggetto,
                      testo: s.testo,
                      allegati: s.allegati,
                      intervallo_giorni: s.intervallo_giorni,
                      prossimo_invio: s.prossimo_invio,
                      modalita: s.modalita,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">Messaggi</h3>
        <ElencoPec messaggi={lista} stati={stati} vuoto="Nessuna PEC collegata. Le PEC arrivate e inviate per questa pratica compaiono qui da sole." />
      </section>
    </div>
  );
}
