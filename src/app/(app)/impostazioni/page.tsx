import { istanteFa } from "@/lib/format";
import Link from "next/link";
import { ImpostazioniPec } from "@/components/pec/azioni";
import { SERVER_LEGALMAIL } from "@/lib/pec/casella";
import { oggiRoma } from "@/lib/tempo";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { richiediRuolo, ETICHETTE_RUOLO } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { aiDisponibile } from "@/lib/ai/claude";
import { FormSede, FormUtente, AzioniUtente, SediUtente } from "./forms";
import { Avanzate } from "./avanzate";
import { importazioneAttiva } from "@/lib/impostazioni";
import { BackupNotturno } from "./backup-notturno";
import { cronConfigurato } from "@/lib/cron";
import type { StatoBackup } from "@/lib/backup-notturno";

// «Esegui ora» del backup notturno può durare fino a 4 minuti
export const maxDuration = 300;

export default async function ImpostazioniPage({ searchParams }: PageProps<"/impostazioni">) {
  const sp = await searchParams;
  const p = await richiediRuolo("admin_rete", "titolare");
  const officeId = (p.ruolo === "admin_rete" && typeof sp.sede === "string" ? sp.sede : p.office_id) ?? "";
  const supabase = await createClient();
  const { data: sede } = await supabase.from("offices").select("*").eq("id", officeId).maybeSingle();
  if (!sede) notFound();
  // utenti della sede: quelli che ci lavorano di base e i collaboratori assegnati anche a questa sede
  const { data: assegnati } = await supabase.from("profili_sedi").select("profile_id").eq("office_id", officeId);
  const idAssegnati = (assegnati ?? []).map((a) => a.profile_id);
  const { data: utenti } = await supabase
    .from("profiles")
    .select("id, nome_completo, email, ruolo, attivo, office_id")
    .or(`office_id.eq.${officeId}${idAssegnati.length ? `,id.in.(${idAssegnati.join(",")})` : ""}`)
    .order("nome_completo");
  const { data: sediUtenti } = (utenti ?? []).length
    ? await supabase
        .from("profili_sedi")
        .select("profile_id, office_id")
        .in(
          "profile_id",
          (utenti ?? []).map((u) => u.id),
        )
    : { data: [] };
  const { data: tutteLeSedi } = p.ruolo === "admin_rete" ? await supabase.from("offices").select("id, nome").order("nome") : { data: null };
  const nomeSede = new Map((tutteLeSedi ?? []).map((s) => [s.id, s.nome]));
  const sediDi = (u: { id: string; office_id: string | null }) => {
    const ss = (sediUtenti ?? []).filter((x) => x.profile_id === u.id).map((x) => x.office_id);
    return ss.length ? ss : u.office_id ? [u.office_id] : [];
  };
  // doppio controllo degli utenti (dati di accesso: solo con la chiave di servizio)
  const adminAuth = createAdminClient().auth.admin;
  const fattori = await Promise.all(
    (utenti ?? []).map(async (u) => ({ id: u.id, f: (await adminAuth.mfa.listFactors({ userId: u.id })).data?.factors ?? [] })),
  );
  const conDoppioControllo = new Set(fattori.filter((x) => x.f.some((f) => f.status === "verified")).map((x) => x.id));
  // ultimo accesso: per la pulizia periodica degli account (chi non entra da 60 giorni va controllato)
  const ultimoAccesso = new Map(
    await Promise.all((utenti ?? []).map(async (u) => [u.id, (await adminAuth.getUserById(u.id)).data.user?.last_sign_in_at ?? null] as const)),
  );
  const limiteInattivi = istanteFa(60);
  const daControllare = (id: string) => {
    const t = ultimoAccesso.get(id);
    return !t || t < limiteInattivi;
  };
  const { data: statoBackup } = await supabase.from("impostazioni_rete").select("valore").eq("chiave", "backup_stato").maybeSingle();
  const { data: segreto } = await createAdminClient()
    .from("office_secrets")
    .select("wa_access_token, callbell_api_token, callbell_webhook_token, pec_password_cifrata")
    .eq("office_id", officeId)
    .maybeSingle();

  // indirizzo pubblico: dalla configurazione, altrimenti ricavato dalla richiesta
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const dominio = process.env.NEXT_PUBLIC_APP_URL ?? (host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : "https://<dominio-del-gestionale>");
  const webhookUrl = `${dominio}/api/whatsapp/webhook`;
  const webhookCallbell = segreto?.callbell_webhook_token ? `${dominio}/api/callbell/webhook/${officeId}?token=${segreto.callbell_webhook_token}` : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Impostazioni sede</h1>
        <p className="text-sm text-slate-500">{sede.nome}</p>
      </div>

      <FormSede
        sede={sede}
        haTokenCallbell={!!segreto?.callbell_api_token}
        webhookCallbell={webhookCallbell}
        haToken={!!segreto?.wa_access_token}
        haTokenGlobale={!!process.env.WHATSAPP_ACCESS_TOKEN}
        aiAttiva={aiDisponibile()}
        webhookUrl={webhookUrl}
      />

      <section id="pec" className="card scroll-mt-6 space-y-3 p-5">
        <div>
          <h2 className="font-semibold">PEC</h2>
          <p className="text-sm text-slate-500">
            Il gestionale legge la casella ogni 10 minuti mentre qualcuno lo usa: collega le PEC arrivate alla pratica giusta, archivia le ricevute di consegna
            e invia i solleciti. La password viene salvata cifrata e non è mai visibile.
          </p>
        </div>
        <ImpostazioniPec
          officeId={officeId}
          sede={sede}
          passwordSalvata={!!segreto?.pec_password_cifrata}
          oggi={oggiRoma()}
          serverPredefiniti={SERVER_LEGALMAIL}
          altreSedi={p.ruolo === "admin_rete" ? ((await supabase.from("offices").select("id, nome").neq("id", officeId).order("nome")).data ?? []) : []}
        />
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Backup dei dati</h2>
        {p.ruolo === "admin_rete" && <BackupNotturno stato={(statoBackup?.valore as unknown as StatoBackup) ?? null} cronAttivo={cronConfigurato()} />}
        <p className="text-sm text-slate-600">
          Oltre alla copia automatica, puoi scaricare quando vuoi tutti i dati (clienti, diario, pratiche, agenda, attività, WhatsApp) in un file ZIP che si
          apre con Excel. I file dei documenti non sono inclusi. Utile da conservare anche fuori da Supabase, ad esempio su un disco esterno.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/backup?sede=${officeId}`} className="btn-primary">
            Scarica backup di questa sede
          </a>
          {p.ruolo === "admin_rete" && (
            <a href="/api/backup" className="btn-secondary">
              Scarica backup di tutta la rete
            </a>
          )}
        </div>
        <p className="text-xs text-amber-700">Il file contiene dati personali dei clienti: non inviarlo per email e non salvarlo su computer condivisi.</p>
      </section>

      <section className="card p-5">
        <h2 className="mb-4 font-semibold">Utenti della sede</h2>
        <div className="mb-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {utenti?.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <div className="flex-1">
                <div className={`font-medium ${u.attivo ? "" : "text-slate-400 line-through"}`}>{u.nome_completo || u.email}</div>
                <div className="text-xs text-slate-500">
                  {u.email} · {ETICHETTE_RUOLO[u.ruolo]} ·{" "}
                  {conDoppioControllo.has(u.id) ? (
                    <span className="text-green-700">doppio controllo attivo</span>
                  ) : (
                    <span className="text-amber-700">senza doppio controllo</span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  Ultimo accesso:{" "}
                  {ultimoAccesso.get(u.id)
                    ? new Date(ultimoAccesso.get(u.id)!).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" })
                    : "mai"}
                  {u.attivo && daControllare(u.id) && (
                    <span className="ml-1 badge bg-amber-50 text-amber-800" title="Se non lavora più con voi, disattivalo">
                      da controllare: nessun accesso da 60 giorni
                    </span>
                  )}
                  {" · "}
                  <Link href={`/registro?utente=${u.id}`} className="text-brand-700 hover:underline">
                    accessi
                  </Link>
                </div>
              </div>
              {u.id !== p.id && (p.ruolo === "admin_rete" || u.ruolo === "operatore") && (
                <AzioniUtente userId={u.id} attivo={u.attivo} doppioControllo={conDoppioControllo.has(u.id)} />
              )}
              {sediDi(u).length > 1 && (
                <div className="w-full text-xs text-slate-500">
                  Lavora in {sediDi(u).length} sedi
                  {tutteLeSedi
                    ? `: ${sediDi(u)
                        .map((id) => nomeSede.get(id) ?? "?")
                        .join(", ")}`
                    : ""}
                  {u.office_id !== officeId && " · sede di base: un'altra"}
                </div>
              )}
              {p.ruolo === "admin_rete" && u.ruolo !== "admin_rete" && tutteLeSedi && <SediUtente userId={u.id} tutte={tutteLeSedi} scelte={sediDi(u)} />}
            </div>
          ))}
        </div>
        <FormUtente officeId={officeId} ruoli={p.ruolo === "admin_rete" ? ["operatore", "titolare", "admin_rete"] : ["operatore"]} />
      </section>
      {p.ruolo === "admin_rete" && (
        <Avanzate
          importazione={await importazioneAttiva(supabase)}
          mfaObbligatoria={(await supabase.from("impostazioni_rete").select("valore").eq("chiave", "mfa_obbligatoria").maybeSingle()).data?.valore === true}
        />
      )}
    </div>
  );
}
