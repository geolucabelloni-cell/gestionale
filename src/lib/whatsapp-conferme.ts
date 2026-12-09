/**
 * Messaggi che non richiedono risposta: conferme, ringraziamenti, saluti di chiusura, emoji.
 * A questi l'assistente non risponde mai (né risposta automatica né messaggio di cortesia).
 */
const CONFERME = new Set([
  "ok", "okay", "okk", "okei", "k", "va bene", "vabene", "va benissimo", "perfetto", "ottimo", "benissimo", "d'accordo", "daccordo", "capito", "ricevuto",
  "si", "sì", "certo", "grazie", "grazie mille", "grazie tante", "ok grazie", "perfetto grazie", "va bene grazie", "grazie a lei", "grazie a te",
  "ciao", "ciao grazie", "buona giornata", "buona serata", "a presto", "arrivederci",
  "d'accord", "daccord", "merci", "merci beaucoup", "ok merci", "parfait", "parfait merci", "très bien", "tres bien", "oui", "bonne journée", "bonne journee",
  "thanks", "thank you", "thank you very much", "thx", "ok thanks", "ok thank you", "yes", "alright", "fine", "great", "perfect", "noted", "got it",
  "gracias", "vale", "de acuerdo", "obrigado", "obrigada", "shukran", "شكرا", "شكراً", "تمام", "حسنا", "mulțumesc", "multumesc", "dhanyavaad", "dhanyavad",
]);

export function soloConferma(testo: string | null | undefined): boolean {
  if (!testo) return false;
  const t = testo.trim();
  if (!t || t.length > 40) return false;
  // solo emoji, simboli e spazi (👍 🙏 😊 ...)
  if (!/[\p{L}\p{N}]/u.test(t)) return true;
  const pulito = t
    .toLowerCase()
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " ")
    .replace(/[.,!?;:…"«»()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return CONFERME.has(pulito);
}
