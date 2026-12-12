import "server-only";
import { simpleParser, type ParsedMail, type AddressObject } from "mailparser";

/**
 * Lettura dei messaggi PEC.
 * Una PEC ricevuta è una «busta di trasporto» del gestore (intestazione X-Trasporto) che contiene
 * il messaggio originale (postacert.eml) e i dati di certificazione (daticert.xml).
 * Le ricevute hanno l'intestazione X-Ricevuta (accettazione, avvenuta-consegna, ...) e
 * X-Riferimento-Message-ID con l'identificativo del messaggio inviato a cui si riferiscono.
 */
export type TipoPec =
  | "posta-certificata"
  | "inviata"
  | "accettazione"
  | "non-accettazione"
  | "presa-in-carico"
  | "avvenuta-consegna"
  | "errore-consegna"
  | "preavviso-errore-consegna"
  | "rilevazione-virus"
  | "altro";

export const RICEVUTE: TipoPec[] = [
  "accettazione",
  "non-accettazione",
  "presa-in-carico",
  "avvenuta-consegna",
  "errore-consegna",
  "preavviso-errore-consegna",
  "rilevazione-virus",
];
export const RICEVUTE_ERRORE: TipoPec[] = ["non-accettazione", "errore-consegna", "preavviso-errore-consegna", "rilevazione-virus"];

export type AllegatoPec = { nome: string; mime: string; contenuto: Buffer };
export type MessaggioPec = {
  tipo: TipoPec;
  messageId: string;
  riferimento: string | null;
  mittente: string | null;
  destinatari: string[];
  oggetto: string;
  testo: string;
  data: Date;
  allegati: AllegatoPec[];
};

const TECNICI = new Set(["daticert.xml", "smime.p7s", "postacert.eml"]);
const pulisciId = (s: string | undefined | null) => (s ?? "").trim().replace(/^<|>$/g, "");
const indirizzi = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean);
const intestazione = (m: ParsedMail, nome: string) => {
  const v = m.headers.get(nome);
  return typeof v === "string" ? v.trim() : v ? String(v).trim() : "";
};

/** Toglie dall'oggetto delle buste e delle ricevute il prefisso del gestore (es. «POSTA CERTIFICATA: », «CONSEGNA: »). */
export function oggettoOriginale(oggetto: string) {
  return oggetto
    .replace(
      /^(POSTA CERTIFICATA|ANOMALIA MESSAGGIO|ACCETTAZIONE|NON ACCETTAZIONE|PRESA IN CARICO|CONSEGNA|AVVENUTA CONSEGNA|ERRORE CONSEGNA|AVVISO DI MANCATA CONSEGNA|PREAVVISO DI MANCATA CONSEGNA|AVVISO DI NON ACCETTAZIONE)\s*:\s*/i,
      "",
    )
    .trim();
}

function daDaticert(xml: string, tag: string) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim() : "";
}

/**
 * Estrae dalla busta la parte «message/rfc822» (postacert.eml) così com'è.
 * Serve perché le librerie di lettura email «srotolano» il messaggio incluso mescolandolo alla busta.
 */
export function estraiPostacert(raw: Buffer): Buffer | null {
  const testo = raw.toString("latin1"); // 1 byte = 1 carattere: le posizioni restano quelle dei byte
  const cerca = (blocco: string, profondita: number): string | null => {
    if (profondita > 6) return null;
    const fineIntestazioni = blocco.search(/\r?\n\r?\n/);
    if (fineIntestazioni < 0) return null;
    const intestazioni = blocco.slice(0, fineIntestazioni).replace(/\r?\n[ \t]+/g, " ");
    const corpo = blocco.slice(fineIntestazioni).replace(/^\r?\n\r?\n/, "");
    const tipo =
      intestazioni
        .match(/^content-type:\s*([^;\r\n]+)/im)?.[1]
        .trim()
        .toLowerCase() ?? "text/plain";
    if (tipo === "message/rfc822") {
      const codifica = intestazioni.match(/^content-transfer-encoding:\s*(\S+)/im)?.[1].toLowerCase();
      return codifica === "base64" ? Buffer.from(corpo.replace(/\s+/g, ""), "base64").toString("latin1") : corpo;
    }
    if (!tipo.startsWith("multipart/")) return null;
    const confine = intestazioni.match(/boundary="?([^";\r\n]+)"?/i)?.[1];
    if (!confine) return null;
    const parti = corpo.split(new RegExp(`\\r?\\n?--${confine.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \t]*\\r?\\n`));
    for (const parte of parti.slice(1)) {
      const trovato = cerca(parte, profondita + 1);
      if (trovato) return trovato;
    }
    return null;
  };
  const r = cerca(testo, 0);
  return r ? Buffer.from(r, "latin1") : null;
}

/** `inviata`: il messaggio viene dalla cartella della posta inviata (è un nostro invio, senza busta). */
export async function leggiMessaggio(raw: Buffer, inviata = false): Promise<MessaggioPec> {
  const busta = await simpleParser(raw, { skipHtmlToText: false });
  const messageId = pulisciId(busta.messageId) || `senza-id-${(busta.date ?? new Date()).getTime()}`;
  const allegati = busta.attachments ?? [];
  const daticert = allegati.find((a) => (a.filename ?? "").toLowerCase() === "daticert.xml");
  const xml = daticert ? daticert.content.toString("utf8") : "";
  const ricevuta = intestazione(busta, "x-ricevuta").toLowerCase() || (xml && !intestazione(busta, "x-trasporto") ? daDaticert(xml, "tipo") : "");

  if (inviata) {
    return {
      tipo: "inviata",
      messageId,
      riferimento: null,
      mittente: indirizzi(busta.from)[0] ?? null,
      destinatari: [...indirizzi(busta.to), ...indirizzi(busta.cc)],
      oggetto: busta.subject ?? "",
      testo: (busta.text ?? "").slice(0, 20000),
      data: busta.date ?? new Date(),
      allegati: allegati
        .filter((a) => !TECNICI.has((a.filename ?? "").toLowerCase()))
        .map((a) => ({ nome: a.filename ?? "allegato", mime: a.contentType, contenuto: a.content })),
    };
  }

  if (ricevuta && (RICEVUTE as string[]).includes(ricevuta)) {
    return {
      tipo: ricevuta as TipoPec,
      messageId,
      riferimento: pulisciId(intestazione(busta, "x-riferimento-message-id")) || pulisciId(daDaticert(xml, "msgid")) || null,
      mittente: indirizzi(busta.from)[0] ?? null,
      destinatari: indirizzi(busta.to),
      oggetto: oggettoOriginale(busta.subject ?? ""),
      testo: (busta.text ?? "").slice(0, 5000),
      data: busta.date ?? new Date(),
      allegati: [],
    };
  }

  // posta certificata: il contenuto vero è nel postacert.eml
  const postacert =
    allegati.find((a) => (a.filename ?? "").toLowerCase() === "postacert.eml" || a.contentType === "message/rfc822")?.content ?? estraiPostacert(raw);
  if (postacert) {
    const interno = await simpleParser(postacert);
    return {
      tipo: intestazione(busta, "x-trasporto").toLowerCase() === "posta-certificata" || xml ? "posta-certificata" : "altro",
      messageId,
      riferimento: null,
      mittente: indirizzi(interno.from)[0] ?? indirizzi(busta.replyTo)[0] ?? null,
      destinatari: [...indirizzi(interno.to), ...indirizzi(interno.cc)],
      oggetto: interno.subject ?? oggettoOriginale(busta.subject ?? ""),
      testo: (interno.text ?? "").slice(0, 20000),
      data: interno.date ?? busta.date ?? new Date(),
      allegati: (interno.attachments ?? [])
        .filter((a) => !TECNICI.has((a.filename ?? "").toLowerCase()))
        .map((a) => ({ nome: a.filename ?? "allegato", mime: a.contentType, contenuto: a.content })),
    };
  }

  // messaggio non certificato (es. email ordinaria arrivata nella casella PEC)
  return {
    tipo: "altro",
    messageId,
    riferimento: null,
    mittente: indirizzi(busta.from)[0] ?? null,
    destinatari: indirizzi(busta.to),
    oggetto: busta.subject ?? "",
    testo: (busta.text ?? "").slice(0, 20000),
    data: busta.date ?? new Date(),
    allegati: allegati
      .filter((a) => !TECNICI.has((a.filename ?? "").toLowerCase()))
      .map((a) => ({ nome: a.filename ?? "allegato", mime: a.contentType, contenuto: a.content })),
  };
}

/** Indizi per riconoscere il cliente: tag dello studio (es. 2770ss), CUI, codice fiscale, n. Vestanet. */
export function indizi(testo: string) {
  const unici = (xs: string[]) => [...new Set(xs)];
  return {
    tag: unici([...testo.matchAll(/(?<![\w])(\d{3,5})\s?ss(?![\w])/gi)].map((m) => `${m[1]}ss`)),
    cui: unici([...testo.matchAll(/\bCUI\s*[:.\-]?\s*([A-Z0-9]{7})\b/gi)].map((m) => m[1].toUpperCase())),
    codiciFiscali: unici([...testo.matchAll(/\b([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])\b/gi)].map((m) => m[1].toUpperCase())),
    vestanet: unici([...testo.matchAll(/\bVESTANET\s*[:.\-]?\s*([A-Z]{2}\d{5,8})\b/gi)].map((m) => m[1].toUpperCase())),
  };
}
