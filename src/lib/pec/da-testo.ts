/**
 * PEC stampata in PDF (o copiata come testo): «Da:», «Inviato:», «A:», «Cc:», «Oggetto:», «Allegati:», poi il testo.
 * Ricava destinatario, oggetto e testo da usare come base per una nuova PEC. Logica pura.
 */
export type PecDaTesto = { mittente: string | null; destinatario: string | null; oggetto: string; testo: string };

const INTESTAZIONE = /^\s*(da|from|inviato|data|date|a|to|cc|ccn|oggetto|subject|allegati|attachments)\s*:\s*(.*)$/i;
const FILE = /\.(pdf|p7m|jpe?g|png|tiff?|heic|docx?|odt|xlsx?|zip|rar|eml|txt|xml)\b/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

const SALUTO = /^(?:Spett\.?le|Spettabile|Gentil[ei]|Egregi[oa]?|Ill\.?mo|On\.?le|Alla\s|Al\s|Buongiorno|Buonasera)\b/i;

/** Alcuni PDF non hanno gli «a capo»: si rimettono prima delle intestazioni e del saluto iniziale. */
function conAcapo(t: string) {
  if (t.includes("\n") || !/\b(oggetto|da)\s*:/i.test(t)) return t;
  return t
    .replace(/\s+(?=(?:Da|Inviato|Data|A|Cc|Oggetto|Allegati)\s*:)/g, "\n")
    .replace(/\s+(?=(?:Spett\.?le|Spettabile|Gentil[ei]|Egregi[oa]?|Ill\.?mo|On\.?le|Buongiorno|Buonasera)\b)/, "\n");
}

export function leggiPecDaTesto(grezzo: string): PecDaTesto {
  const righe = conAcapo(grezzo.replace(/\r/g, "")).split("\n");
  const campi: Record<string, string[]> = {};
  let corrente: string | null = null;
  let i = 0;
  // intestazione: le righe «Campo: valore»; le righe successive senza «:» continuano il campo (oggetto e allegati lunghi)
  for (; i < righe.length; i++) {
    const r = righe[i].trim();
    const m = r.match(INTESTAZIONE);
    if (m) {
      corrente = m[1].toLowerCase();
      (campi[corrente] ??= []).push(m[2].trim());
      continue;
    }
    if (!r) {
      if (Object.keys(campi).length) {
        i++;
        break;
      }
      continue;
    }
    // continuazione: oggetto lungo o elenco di allegati (nomi di file)
    if (SALUTO.test(r)) break; // «Spett.le …»: inizia il testo
    if (corrente === "oggetto" || corrente === "subject" || ((corrente === "allegati" || corrente === "attachments") && FILE.test(r))) {
      campi[corrente].push(r);
      continue;
    }
    break;
  }
  if (!Object.keys(campi).length) i = 0; // nessuna intestazione: tutto è testo
  const unisci = (k: string[]) =>
    k
      .flatMap((x) => campi[x] ?? [])
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  const indirizzo = (k: string[]) => unisci(k).match(EMAIL)?.[0]?.toLowerCase() ?? null;
  const testo = righe
    .slice(i)
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { mittente: indirizzo(["da", "from"]), destinatario: indirizzo(["a", "to"]), oggetto: unisci(["oggetto", "subject"]), testo };
}
