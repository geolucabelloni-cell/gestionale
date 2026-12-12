import "server-only";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

/**
 * Collegamento alla casella PEC (IMAP per leggere, SMTP per inviare).
 * Server predefiniti di Legalmail (InfoCert); modificabili nelle impostazioni della sede.
 * Nelle prove automatiche (PEC_FINTA_URL) si usa una casella finta via HTTP.
 */
export const SERVER_LEGALMAIL = { imap: "mbox.cert.legalmail.it", smtp: "sendm.cert.legalmail.it" };

export type ConfigCasella = { indirizzo: string; password: string; imapHost?: string | null; smtpHost?: string | null };
export type Cartella = "arrivo" | "inviate";
export type MessaggioGrezzo = { uid: number; raw: Buffer };
export type DaInviare = { a: string; oggetto: string; testo: string; allegati: { nome: string; mime: string; contenuto: Buffer }[] };

export interface Casella {
  /** Messaggi con uid maggiore di `daUid` (al massimo `limite`), in ordine. */
  nuovi(cartella: Cartella, daUid: number, limite: number, dal?: string | null): Promise<MessaggioGrezzo[]>;
  /** Invia e restituisce il Message-ID e il messaggio esatto inviato (da conservare nella pratica). */
  invia(m: DaInviare): Promise<{ messageId: string; raw: Buffer }>;
  chiudi(): Promise<void>;
}

export async function apriCasella(cfg: ConfigCasella): Promise<Casella> {
  return process.env.PEC_FINTA_URL ? casellaFinta(process.env.PEC_FINTA_URL, cfg) : casellaVera(cfg);
}

async function casellaVera(cfg: ConfigCasella): Promise<Casella> {
  const imap = new ImapFlow({
    host: cfg.imapHost || SERVER_LEGALMAIL.imap,
    port: 993,
    secure: true,
    auth: { user: cfg.indirizzo, pass: cfg.password },
    logger: false,
    socketTimeout: 60_000,
  });
  await imap.connect();
  let cartellaInviate: string | null | undefined;
  const percorso = async (c: Cartella) => {
    if (c === "arrivo") return "INBOX";
    if (cartellaInviate === undefined) {
      const elenco = await imap.list();
      cartellaInviate = elenco.find((x) => x.specialUse === "\\Sent")?.path ?? elenco.find((x) => /sent|inviat/i.test(x.name))?.path ?? null;
    }
    return cartellaInviate;
  };
  return {
    async nuovi(c, daUid, limite, dal) {
      const p = await percorso(c);
      if (!p) return [];
      const lock = await imap.getMailboxLock(p);
      try {
        // prima lettura: si parte dai messaggi arrivati dalla data scelta, non da tutta la storia della casella
        if (daUid === 0 && dal) {
          const uids = await imap.search({ since: new Date(dal) }, { uid: true });
          if (!uids || !uids.length) return [];
          daUid = Math.min(...uids) - 1;
        }
        const out: MessaggioGrezzo[] = [];
        for await (const m of imap.fetch(`${daUid + 1}:*`, { uid: true, source: true }, { uid: true })) {
          if (m.uid > daUid && m.source) out.push({ uid: m.uid, raw: m.source });
          if (out.length >= limite) break;
        }
        return out.sort((a, b) => a.uid - b.uid);
      } finally {
        lock.release();
      }
    },
    async invia(m) {
      const pronto = await componi(cfg.indirizzo, m);
      const smtp = nodemailer.createTransport({
        host: cfg.smtpHost || SERVER_LEGALMAIL.smtp,
        port: 465,
        secure: true,
        auth: { user: cfg.indirizzo, pass: cfg.password },
      });
      await smtp.sendMail({ envelope: { from: cfg.indirizzo, to: [m.a] }, raw: pronto.raw });
      return pronto;
    },
    async chiudi() {
      await imap.logout().catch(() => undefined);
    },
  };
}

/** Il messaggio completo (MIME) com'è inviato: lo stesso file finisce nei documenti della pratica. */
async function componi(da: string, m: DaInviare, messageId?: string): Promise<{ messageId: string; raw: Buffer }> {
  const info = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: da,
    to: m.a,
    subject: m.oggetto,
    text: m.testo,
    messageId: messageId ? `<${messageId}>` : undefined,
    attachments: m.allegati.map((a) => ({ filename: a.nome, content: a.contenuto, contentType: a.mime })),
  });
  return { messageId: (info.messageId ?? "").replace(/^<|>$/g, ""), raw: info.message as Buffer };
}

function casellaFinta(base: string, cfg: ConfigCasella): Casella {
  return {
    async nuovi(c, daUid, limite, dal) {
      const r = await fetch(`${base}/pec/${c}?da=${daUid}&limite=${limite}&dal=${dal ?? ""}&casella=${encodeURIComponent(cfg.indirizzo)}`);
      if (!r.ok) throw new Error(`Casella finta: ${r.status}`);
      const dati = (await r.json()) as { uid: number; raw: string }[];
      return dati.map((d) => ({ uid: d.uid, raw: Buffer.from(d.raw, "base64") }));
    },
    async invia(m) {
      const r = await fetch(`${base}/pec/invia`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ da: cfg.indirizzo, ...m, allegati: m.allegati.map((a) => ({ ...a, contenuto: a.contenuto.toString("base64") })) }),
      });
      if (!r.ok) throw new Error(`Casella finta: ${r.status}`);
      const { messageId } = (await r.json()) as { messageId: string };
      const { raw } = await componi(cfg.indirizzo, m, messageId);
      return { messageId, raw };
    },
    async chiudi() {},
  };
}
