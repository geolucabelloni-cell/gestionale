import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { contattiConMessaggiDal, leggiEventoCallbell, messaggiContatto, scaricaAllegatoCallbell, type EventoCallbell } from "@/lib/callbell";
import { caricaSede, elaboraMessaggio, registraInArrivo } from "@/lib/whatsapp-service";

/**
 * Un messaggio di Callbell (dal webhook o recuperato dopo): lo registra e restituisce l'elaborazione lenta
 * (allegati, AI) da fare dopo. Il webhook la esegue dopo aver risposto a Callbell, il recupero subito.
 */
export async function gestisciEventoCallbell(
  sede: string,
  ev: EventoCallbell,
  opz: { creatoIl?: string; recuperato?: boolean } = {},
): Promise<{ nuovo: boolean; dopo?: () => Promise<void> }> {
  const db = createAdminClient();
  if (ev.tipo === "stato") {
    await db.from("whatsapp_messages").update({ stato_invio: ev.stato }).eq("wa_message_id", ev.id);
    return { nuovo: false };
  }
  if (ev.tipo !== "messaggio" || !ev.telefono) return { nuovo: false };

  if (ev.inArrivo) {
    const id = await registraInArrivo(sede, {
      idEsterno: ev.id,
      telefono: ev.telefono,
      nomeProfilo: ev.nome,
      tipo: ev.allegati.length ? "document" : "text",
      testo: ev.testo,
      creatoIl: opz.creatoIl,
    });
    if (!id) return { nuovo: false };
    return {
      nuovo: true,
      dopo: async () => {
        // il primo allegato viene archiviato con il messaggio, gli altri come messaggi separati
        const [primo, ...altri] = ev.allegati;
        for (const [i, url] of altri.entries()) {
          const idAltro = await registraInArrivo(sede, {
            idEsterno: `${ev.id}#${i + 1}`,
            telefono: ev.telefono,
            nomeProfilo: ev.nome,
            tipo: "document",
            testo: null,
            creatoIl: opz.creatoIl,
          });
          if (idAltro)
            await elaboraMessaggio(
              idAltro,
              { scarica: () => scaricaAllegatoCallbell(url), filename: null, caption: null },
              { recuperato: opz.recuperato },
            ).catch(console.error);
        }
        await elaboraMessaggio(id, primo ? { scarica: () => scaricaAllegatoCallbell(primo), filename: null, caption: null } : null, {
          recuperato: opz.recuperato,
        }).catch((e) => console.error("[callbell] elaborazione fallita", e));
      },
    };
  }

  // messaggio inviato dallo studio direttamente dall'app Callbell: lo registriamo per avere lo storico completo
  const { data: cli } = await db.from("clients").select("id").eq("office_id", sede).eq("telefono", ev.telefono).is("eliminato_at", null).limit(1).maybeSingle();
  const { error } = await db.from("whatsapp_messages").insert({
    office_id: sede,
    client_id: cli?.id ?? null,
    wa_message_id: ev.id,
    telefono: ev.telefono,
    direzione: "out",
    testo: ev.testo,
    tipo: ev.allegati.length ? "document" : "text",
    stato_invio: "sent",
    ...(opz.creatoIl ? { created_at: opz.creatoIl } : {}),
  });
  if (error) return { nuovo: false };
  // lo studio ha risposto: i messaggi precedenti del cliente non sono più da gestire
  let q = db.from("whatsapp_messages").update({ da_gestire: false }).eq("office_id", sede).eq("telefono", ev.telefono).eq("da_gestire", true);
  if (opz.creatoIl) q = q.lt("created_at", opz.creatoIl);
  await q;
  return { nuovo: true };
}

/** Finestra controllata a ogni giro: copre anche una notte o un fine settimana con il controllo notturno. */
const ORE_FINESTRA = 26;
const MINUTI_TRA_GIRI = Number(process.env.CALLBELL_RECUPERO_MINUTI ?? 5);
const ultimoGiro = new Map<string, number>();

/**
 * Recupera da Callbell i messaggi che il webhook non ha consegnato: chiede i contatti che hanno scritto nelle
 * ultime ore e, per chi ha scritto dopo l'ultimo messaggio che il gestionale conosce, legge e registra quelli mancanti.
 */
export async function recuperaCallbell(officeId: string, opz: { forza?: boolean } = {}) {
  const adesso = Date.now();
  if (!opz.forza && adesso - (ultimoGiro.get(officeId) ?? 0) < MINUTI_TRA_GIRI * 60_000) return { saltato: true, recuperati: 0 };
  ultimoGiro.set(officeId, adesso);

  const sede = await caricaSede(officeId);
  const token = sede?.callbell_api_token || process.env.CALLBELL_API_TOKEN;
  if (!sede || sede.wa_provider !== "callbell" || !token) return { saltato: true, recuperati: 0 };

  const db = createAdminClient();
  const dal = new Date(adesso - ORE_FINESTRA * 3_600_000).toISOString();
  let recuperati = 0;
  for (const c of await contattiConMessaggiDal(token, dal)) {
    const telefono = (c.phoneNumber ?? "").replace(/\D/g, "");
    if (!telefono || !c.lastInboundMessageAt) continue;
    const { data: ultimo } = await db
      .from("whatsapp_messages")
      .select("created_at")
      .or(`office_id.eq.${officeId},canale_office_id.eq.${officeId}`) // anche le chat trasferite ad altre sedi
      .eq("telefono", telefono)
      .eq("direzione", "in")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    // l'ultimo messaggio del cliente è già nel gestionale (l'ora di Callbell è al secondo, la nostra è quella di arrivo)
    if (ultimo && Date.parse(ultimo.created_at) >= Date.parse(c.lastInboundMessageAt) - 2000) continue;
    const da = ultimo ? new Date(Math.max(Date.parse(ultimo.created_at) - 10 * 60_000, Date.parse(dal))).toISOString() : dal;
    for (const m of await messaggiContatto(token, c.uuid, da)) {
      if (m.status === "note") continue; // note interne e messaggi di sistema di Callbell
      const ev = leggiEventoCallbell({ event: "message_created", payload: { ...m, contact: { phoneNumber: c.phoneNumber, name: c.name } } });
      const r = await gestisciEventoCallbell(officeId, ev, { creatoIl: m.createdAt, recuperato: true });
      if (r.nuovo) recuperati++;
      await r.dopo?.();
    }
  }
  return { saltato: false, recuperati };
}
