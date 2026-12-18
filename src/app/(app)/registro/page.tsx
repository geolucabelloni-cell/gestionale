import Link from "next/link";
import { richiediRuolo } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dataOra, istanteFa } from "@/lib/format";
import { AZIONI, dispositivo } from "@/lib/registro";

const GIORNI = [1, 7, 30, 90];

/**
 * Registro (sede centrale: tutte le sedi; titolare: la sua sede).
 * Accessi: chi è entrato, quando, da dove, e i tentativi falliti. Attività: consultazioni e operazioni importanti.
 * Il registro non si può modificare né cancellare dal gestionale.
 */
export default async function RegistroPage({ searchParams }: PageProps<"/registro">) {
  const sp = await searchParams;
  const p = await richiediRuolo("admin_rete", "titolare");
  const vista = sp.vista === "attivita" ? "attivita" : "accessi";
  const giorni = GIORNI.includes(Number(sp.giorni)) ? Number(sp.giorni) : 7;
  const soloFalliti = sp.falliti === "1";
  const utente = typeof sp.utente === "string" ? sp.utente : "";
  const da = istanteFa(giorni);
  const supabase = await createClient();
  const admin = createAdminClient();

  // utenti visibili (RLS): la sede centrale tutti, il titolare quelli della sua sede
  const { data: utenti } = await supabase
    .from("profiles")
    .select("id, nome_completo, email, office_id, offices!profiles_office_id_fkey(nome)")
    .order("nome_completo");
  const perId = new Map((utenti ?? []).map((u) => [u.id, u]));
  const emails = (utenti ?? []).map((u) => (u.email ?? "").toLowerCase()).filter(Boolean);
  const link = (q: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const tutto = { vista, giorni, falliti: soloFalliti ? "1" : undefined, utente: utente || undefined, ...q };
    for (const [k, v] of Object.entries(tutto)) if (v !== undefined && v !== "") u.set(k, String(v));
    return `/registro?${u}`;
  };

  let accessi: { id: number; email: string; user_id: string | null; riuscito: boolean; ip: string | null; dispositivo: string | null; creato_at: string }[] =
    [];
  let attivita: {
    id: number;
    azione: string;
    entita: string | null;
    entita_id: string | null;
    dettagli: unknown;
    created_at: string;
    user_id: string | null;
    office_id: string | null;
  }[] = [];
  let falliti24 = 0;
  if (vista === "accessi") {
    // il registro dei tentativi lo legge solo il server: qui si filtra per gli utenti che chi guarda può vedere
    let q = admin.from("tentativi_accesso").select("*").gte("creato_at", da).order("creato_at", { ascending: false }).limit(500);
    if (p.ruolo !== "admin_rete") q = q.in("email", emails.length ? emails : ["-"]);
    if (soloFalliti) q = q.eq("riuscito", false);
    if (utente) q = q.eq("user_id", utente);
    accessi = (await q).data ?? [];
    let q24 = admin.from("tentativi_accesso").select("id", { count: "exact", head: true }).eq("riuscito", false).gte("creato_at", istanteFa(1));
    if (p.ruolo !== "admin_rete") q24 = q24.in("email", emails.length ? emails : ["-"]);
    falliti24 = (await q24).count ?? 0;
  } else {
    let q = supabase
      .from("audit_log")
      .select("id, azione, entita, entita_id, dettagli, created_at, user_id, office_id")
      .gte("created_at", da)
      .order("created_at", { ascending: false })
      .limit(500);
    if (utente) q = q.eq("user_id", utente);
    attivita = (await q).data ?? [];
  }
  const nome = (id: string | null, email?: string) => (id && perId.get(id)?.nome_completo) || email || "—";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Registro accessi e attività</h1>
        <p className="text-sm text-slate-500">
          Chi è entrato nel gestionale, da dove, e chi ha consultato o modificato i dati.{" "}
          {p.ruolo === "admin_rete" ? "Tutte le sedi." : "Gli utenti della tua sede."} Le voci non si possono modificare né cancellare.
        </p>
      </div>

      <nav className="flex gap-1 border-b border-slate-200">
        {[
          ["accessi", "Accessi"],
          ["attivita", "Attività"],
        ].map(([id, label]) => (
          <Link
            key={id}
            href={link({ vista: id })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${vista === id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      <form className="flex flex-wrap items-end gap-2 text-sm" action="/registro">
        <input type="hidden" name="vista" value={vista} />
        <div>
          <label className="label">Periodo</label>
          <select name="giorni" defaultValue={giorni} className="input">
            {GIORNI.map((g) => (
              <option key={g} value={g}>
                {g === 1 ? "Ultime 24 ore" : `Ultimi ${g} giorni`}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Utente</label>
          <select name="utente" defaultValue={utente} className="input">
            <option value="">Tutti</option>
            {(utenti ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome_completo || u.email}
              </option>
            ))}
          </select>
        </div>
        {vista === "accessi" && (
          <label className="flex items-center gap-2 pb-2">
            <input type="checkbox" name="falliti" value="1" defaultChecked={soloFalliti} /> Solo tentativi falliti
          </label>
        )}
        <button className="btn-secondary">Filtra</button>
      </form>

      {vista === "accessi" ? (
        <>
          {falliti24 > 0 && (
            <p
              className={`card px-4 py-2 text-sm ${falliti24 >= 10 ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}
            >
              {falliti24} tentativi di accesso falliti nelle ultime 24 ore
              {falliti24 >= 10 ? ": controlla chi è e, se non è un collega, cambia la password di quell'utente." : "."}
            </p>
          )}
          <div className="card overflow-x-auto">
            <table className="w-full text-sm" aria-label="Accessi">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Quando</th>
                  <th className="px-4 py-2">Utente</th>
                  <th className="px-4 py-2">Esito</th>
                  <th className="px-4 py-2">Dispositivo</th>
                  <th className="px-4 py-2">Indirizzo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!accessi.length && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Nessun accesso nel periodo.
                    </td>
                  </tr>
                )}
                {accessi.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2 whitespace-nowrap">{dataOra(a.creato_at)}</td>
                    <td className="px-4 py-2">
                      {nome(a.user_id, a.email)}
                      {a.user_id && perId.get(a.user_id)?.offices?.nome && (
                        <span className="ml-1 text-xs text-slate-400">{perId.get(a.user_id)!.offices!.nome}</span>
                      )}
                      {!a.user_id && <span className="ml-1 text-xs text-slate-400">{a.email}</span>}
                    </td>
                    <td className="px-4 py-2">
                      {a.riuscito ? (
                        <span className="badge bg-green-50 text-green-700">entrato</span>
                      ) : (
                        <span className="badge bg-red-100 text-red-700">password sbagliata</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{dispositivo(a.dispositivo)}</td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-500">{a.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm" aria-label="Attività">
            <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2">Quando</th>
                <th className="px-4 py-2">Utente</th>
                <th className="px-4 py-2">Cosa</th>
                <th className="px-4 py-2">Su cosa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!attivita.length && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    Nessuna attività nel periodo.
                  </td>
                </tr>
              )}
              {attivita.map((a) => {
                const det = (a.dettagli ?? {}) as Record<string, unknown>;
                const descr = String(det.nome ?? det.oggetto ?? det.indirizzo ?? "");
                const cliente = a.entita === "clients" ? a.entita_id : typeof det.cliente === "string" ? det.cliente : null;
                return (
                  <tr key={a.id}>
                    <td className="px-4 py-2 whitespace-nowrap">{dataOra(a.created_at)}</td>
                    <td className="px-4 py-2">{nome(a.user_id)}</td>
                    <td className="px-4 py-2">{AZIONI[a.azione] ?? a.azione}</td>
                    <td className="px-4 py-2 text-slate-600">
                      {cliente ? (
                        <Link href={`/clienti/${cliente}`} className="text-brand-700 hover:underline">
                          {descr || "apri il cliente"}
                        </Link>
                      ) : (
                        descr || "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-400">Sono mostrate al massimo 500 voci: usa i filtri per restringere. Gli accessi si conservano 6 mesi.</p>
    </div>
  );
}
