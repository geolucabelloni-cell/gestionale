import Link from "next/link";
import { tutteLeRighe } from "@/lib/tutte-le-righe";
import { Plus, Search } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { queryClienti } from "@/lib/ricerca";
import { richiediProfilo } from "@/lib/auth";
import { data, giorniA, STATI_PRATICA } from "@/lib/format";
import { formattaTelefono } from "@/lib/telefono";
import { BadgeScadenza } from "@/components/badge-scadenza";

const PER_PAGINA = 50;

export default async function ClientiPage({ searchParams }: PageProps<"/clienti">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const pagina = Math.max(1, Number(sp.p) || 1);
  const profilo = await richiediProfilo();
  const supabase = await createClient();

  const nelDiario = sp.diario !== "no";
  // cerca in anagrafica, etichette (es. «2345ss»), pratiche e diario
  const { data: clienti, count } = await queryClienti(supabase, q, nelDiario)
    .select("id, codice, nome, cognome, cittadinanza, telefono, permesso_tipo, permesso_scadenza, passaporto_scadenza, updated_at, tags, offices(nome)", {
      count: "exact",
    })
    .order("cognome")
    .order("nome")
    .range((pagina - 1) * PER_PAGINA, pagina * PER_PAGINA - 1);
  const pagine = Math.ceil((count ?? 0) / PER_PAGINA);

  // per le colonne in più sui monitor grandi: pratiche in corso e ultima visita dei clienti in pagina
  const ids = (clienti ?? []).map((c) => c.id);
  const [{ data: pratiche }, { data: visite }] = ids.length
    ? await Promise.all([
        supabase.from("cases").select("client_id, tipo, stato").in("client_id", ids).not("stato", "in", "(conclusa_positiva,conclusa_negativa,archiviata)"),
        // tutte le date di visita di questi clienti (a pagine: al massimo 1000 righe per richiesta)
        tutteLeRighe((da, a) => supabase.from("client_notes").select("client_id, data_visita").in("client_id", ids).order("data_visita", { ascending: false }).order("id").range(da, a)).then(
          (data) => ({ data }),
        ),
      ])
    : [{ data: [] }, { data: [] }];
  const ultimaVisita = new Map<string, string>();
  for (const v of visite ?? []) if (!ultimaVisita.has(v.client_id)) ultimaVisita.set(v.client_id, v.data_visita);

  return (
    <div className="mx-auto max-w-[1920px]">
      {sp.cestinato === "1" && (
        <p className="mb-4 rounded-lg bg-green-50 px-4 py-2 text-sm text-green-800">
          Cliente spostato nel cestino. Puoi ripristinarlo entro 30 giorni dalla pagina{" "}
          <Link href="/cestino" className="font-medium underline">
            Cestino
          </Link>
          .
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="mr-2">
          <h1 className="text-2xl font-semibold">Clienti</h1>
          <p className="text-sm text-slate-500">{(count ?? 0).toLocaleString("it-IT")} anagrafiche</p>
        </div>
        <form className="flex min-w-72 flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-60 flex-1">
            <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={q} placeholder="Cerca per nome, codice fiscale, telefono, etichetta (es. 2345ss), pratica…" className="input pl-9" />
          </div>
          <button className="btn-secondary">Cerca</button>
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input type="checkbox" name="diario" value="no" defaultChecked={!nelDiario} /> Escludi il diario
          </label>
        </form>
        <Link href="/clienti/nuovo" className="btn-primary">
          <Plus size={16} /> Nuovo cliente
        </Link>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">N.</th>
              <th className="px-4 py-3">Cliente</th>
              <th className="hidden px-4 py-3 min-[1600px]:table-cell">Cittadinanza</th>
              <th className="hidden px-4 py-3 md:table-cell">Telefono</th>
              <th className="px-4 py-3">Permesso</th>
              <th className="hidden px-4 py-3 min-[1600px]:table-cell">Passaporto</th>
              <th className="hidden px-4 py-3 lg:table-cell">Pratiche in corso</th>
              <th className="hidden px-4 py-3 min-[1440px]:table-cell">Ultima visita</th>
              {profilo.ruolo === "admin_rete" && <th className="hidden px-4 py-3 2xl:table-cell">Sede</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {clienti?.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 text-slate-400">{c.codice}</td>
                <td className="px-4 py-2.5">
                  <Link href={`/clienti/${c.id}`} className="font-medium whitespace-nowrap text-brand-700 hover:underline">
                    {c.cognome} {c.nome}
                  </Link>
                  {c.tags.filter((t) => t !== "importato").length > 0 && (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {c.tags
                        .filter((t) => t !== "importato")
                        .map((t) => (
                          <span
                            key={t}
                            className={`badge ${q && t.toLowerCase().includes(q.toLowerCase().replace(/^#/, "")) ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}
                          >
                            {t}
                          </span>
                        ))}
                    </div>
                  )}
                </td>
                <td className="hidden px-4 py-2.5 min-[1600px]:table-cell">{c.cittadinanza ?? "—"}</td>
                <td className="hidden px-4 py-2.5 whitespace-nowrap md:table-cell">{formattaTelefono(c.telefono) || "—"}</td>
                <td className="px-4 py-2.5">
                  <div className="text-xs text-slate-500">{c.permesso_tipo ?? "—"}</div>
                  {c.permesso_scadenza && (
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      {data(c.permesso_scadenza)} <BadgeScadenza giorni={giorniA(c.permesso_scadenza)} />
                    </div>
                  )}
                </td>
                <td className="hidden px-4 py-2.5 whitespace-nowrap min-[1600px]:table-cell">
                  {c.passaporto_scadenza ? (
                    <div className="flex items-center gap-2">
                      {data(c.passaporto_scadenza)} <BadgeScadenza giorni={giorniA(c.passaporto_scadenza)} />
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="hidden px-4 py-2.5 lg:table-cell">
                  {(pratiche ?? [])
                    .filter((x) => x.client_id === c.id)
                    .map((x, i) => (
                      <div key={i} className="truncate">
                        {x.tipo} <span className="text-xs text-slate-500">({STATI_PRATICA[x.stato]})</span>
                      </div>
                    ))}
                  {!(pratiche ?? []).some((x) => x.client_id === c.id) && <span className="text-slate-400">—</span>}
                </td>
                <td className="hidden px-4 py-2.5 text-slate-600 min-[1440px]:table-cell">{data(ultimaVisita.get(c.id))}</td>
                {profilo.ruolo === "admin_rete" && <td className="hidden px-4 py-2.5 2xl:table-cell">{c.offices?.nome}</td>}
              </tr>
            ))}
            {!clienti?.length && (
              <tr>
                <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                  {q ? "Nessun cliente trovato." : "Nessun cliente. Crea la prima anagrafica."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pagine > 1 && (
        <div className="mt-4 flex justify-center gap-2">
          {pagina > 1 && (
            <Link className="btn-secondary" href={`/clienti?q=${encodeURIComponent(q)}&p=${pagina - 1}${nelDiario ? "" : "&diario=no"}`}>
              ← Precedente
            </Link>
          )}
          <span className="btn-ghost">
            Pagina {pagina} di {pagine}
          </span>
          {pagina < pagine && (
            <Link className="btn-secondary" href={`/clienti?q=${encodeURIComponent(q)}&p=${pagina + 1}${nelDiario ? "" : "&diario=no"}`}>
              Successiva →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
