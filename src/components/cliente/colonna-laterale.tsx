import Link from "next/link";
import { data, STATI_PRATICA } from "@/lib/format";
import { euro } from "@/lib/importi";
import { RiassuntoDiario } from "./riassunto-diario";

export type PraticaLaterale = { id: string; tipo: string; stato: keyof typeof STATI_PRATICA; voci: { voce: string; fatto: boolean }[] };
export type ImpegnoLaterale = { chiave: string; quando: string; testo: string; tab: "agenda" };

/** Colore della scadenza: rosso se scaduta o entro 30 giorni, giallo entro 90, verde oltre. */
export function coloreScadenza(giorni: number | null) {
  if (giorni === null) return "neutro";
  if (giorni <= 30) return "rosso";
  if (giorni <= 90) return "giallo";
  return "verde";
}
const TESTO = { rosso: "text-red-600", giallo: "text-amber-600", verde: "text-green-600", neutro: "text-slate-500" } as const;

function Riquadro({ titolo, href, children }: { titolo: string; href?: string; children: React.ReactNode }) {
  return (
    <section className="card px-4 py-3.5">
      <h3 className="mb-2 flex items-center justify-between text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {titolo}
        {href && (
          <Link href={href} className="text-[11px] font-medium tracking-normal text-brand-600 normal-case hover:underline">
            apri
          </Link>
        )}
      </h3>
      <div className="space-y-1.5 text-sm">{children}</div>
    </section>
  );
}

/**
 * Colonna a destra, solo sui monitor grandi: ciò che serve avere sotto gli occhi
 * mentre si scrive nel diario.
 */
export function ColonnaLaterale(p: {
  clientId: string;
  permesso: { tipo: string | null; scadenza: string | null; giorni: number | null };
  passaporto: { scadenza: string | null; giorni: number | null };
  pratiche: PraticaLaterale[];
  pagamenti: { compenso: number; incassato: number; daIncassare: number };
  impegni: ImpegnoLaterale[];
  riassunto: { testo: string | null; aggiornatoIl: string | null; noteAllora: number | null };
  noteTotali: number;
  aiAttiva: boolean;
}) {
  const base = `/clienti/${p.clientId}`;
  return (
    <aside className="hidden flex-col gap-3 self-start min-[1600px]:sticky min-[1600px]:top-6 min-[1600px]:flex" aria-label="Riepilogo del cliente">
      <Riquadro titolo="Scadenze" href={`${base}?tab=anagrafica`}>
        <div className="flex justify-between gap-2">
          <span>Permesso{p.permesso.tipo ? ` · ${p.permesso.tipo}` : ""}</span>
          <span className={`shrink-0 ${TESTO[coloreScadenza(p.permesso.giorni)]}`}>{p.permesso.scadenza ? data(p.permesso.scadenza) : "—"}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>Passaporto</span>
          <span className={`shrink-0 ${TESTO[coloreScadenza(p.passaporto.giorni)]}`}>{p.passaporto.scadenza ? data(p.passaporto.scadenza) : "—"}</span>
        </div>
      </Riquadro>

      <Riquadro titolo="Pratiche in corso" href={`${base}?tab=pratiche`}>
        {p.pratiche.length === 0 && <p className="text-slate-500">Nessuna</p>}
        {p.pratiche.map((x) => {
          const fatti = x.voci.filter((v) => v.fatto).length;
          const mancanti = x.voci.filter((v) => !v.fatto).map((v) => v.voce);
          return (
            <div key={x.id} className="pb-1">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{x.tipo}</span>
                <span className="shrink-0 text-xs text-slate-500">{STATI_PRATICA[x.stato]}</span>
              </div>
              {x.voci.length > 0 && (
                <>
                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-100">
                    <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.round((fatti / x.voci.length) * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Documenti {fatti} su {x.voci.length}
                    {mancanti.length > 0 && ` · mancano: ${mancanti.slice(0, 3).join(", ")}${mancanti.length > 3 ? "…" : ""}`}
                  </p>
                </>
              )}
            </div>
          );
        })}
      </Riquadro>

      <Riquadro titolo="Pagamenti" href={`${base}?tab=pagamenti`}>
        {p.pagamenti.compenso === 0 && p.pagamenti.incassato === 0 ? (
          <p className="text-slate-500">Nessun compenso indicato</p>
        ) : (
          <>
            <div className="flex justify-between">
              <span>Compenso</span>
              <span className="font-medium">{euro(p.pagamenti.compenso)}</span>
            </div>
            <div className="flex justify-between">
              <span>Incassato</span>
              <span className="text-green-600">{euro(p.pagamenti.incassato)}</span>
            </div>
            <div className="flex justify-between">
              <span>Da incassare</span>
              <span className={p.pagamenti.daIncassare > 0 ? "font-semibold text-red-600" : "text-slate-500"}>{euro(p.pagamenti.daIncassare)}</span>
            </div>
          </>
        )}
      </Riquadro>

      <Riquadro titolo="Prossimi impegni" href={`${base}?tab=agenda`}>
        {p.impegni.length === 0 && <p className="text-slate-500">Nessuno</p>}
        {p.impegni.map((i) => (
          <div key={i.chiave} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">{i.testo}</span>
            <span className="shrink-0 text-xs text-slate-500">{i.quando}</span>
          </div>
        ))}
      </Riquadro>

      {p.noteTotali > 0 && <RiassuntoDiario clientId={p.clientId} {...p.riassunto} noteTotali={p.noteTotali} aiAttiva={p.aiAttiva} className="" />}
    </aside>
  );
}
