/**
 * Una PEC già inviata usata come modello per un altro cliente: i dati del vecchio cliente
 * (cognome, nome, codice fiscale, tag dello studio) diventano quelli del nuovo, rispettando
 * MAIUSCOLO / Iniziale maiuscola. Quello che non si può sostituire con sicurezza (CUI, Vestanet,
 * date, numeri di protocollo) viene segnalato da controllare. Logica pura (usata dal server e nelle prove).
 */
export type DatiCliente = { nome: string; cognome: string; codice_fiscale: string | null; tags: string[] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const capitalizza = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

/** Stesso «stile» della parola trovata: TUTTO MAIUSCOLO, tutto minuscolo o Iniziali Maiuscole. */
function nelloStile(trovato: string, nuovo: string) {
  if (trovato === trovato.toUpperCase()) return nuovo.toUpperCase();
  if (trovato === trovato.toLowerCase()) return nuovo.toLowerCase();
  return capitalizza(nuovo);
}

const tagStudio = (tags: string[]) => tags.find((t) => /^\d{2,5}[a-z]+$/i.test(t)) ?? null;

export function adattaPec(testo: string, da: DatiCliente | null, a: DatiCliente): { testo: string; sostituzioni: number; daControllare: string[] } {
  let out = testo;
  let sostituzioni = 0;
  const sostituisci = (vecchio: string | null | undefined, nuovo: string | null | undefined) => {
    if (!vecchio || !nuovo || vecchio.trim().length < 2) return;
    const re = new RegExp(`(?<![\\p{L}\\d])${escape(vecchio.trim())}(?![\\p{L}\\d])`, "giu");
    out = out.replace(re, (m) => {
      sostituzioni++;
      return nelloStile(m, nuovo);
    });
  };
  if (da) {
    // cognome e nome separatamente, ognuno nel suo stile («SOLIMAN Mahmoud» → «ZAHRANI Fatima»)
    sostituisci(da.cognome, a.cognome);
    sostituisci(da.nome, a.nome);
    if (da.codice_fiscale) {
      const re = new RegExp(escape(da.codice_fiscale), "gi");
      out = out.replace(re, () => {
        sostituzioni++;
        return a.codice_fiscale ?? "[CODICE FISCALE]";
      });
    }
    // tag dello studio, anche scritto «2770 SS»
    const vecchio = tagStudio(da.tags);
    const nuovo = tagStudio(a.tags);
    if (vecchio) {
      const m = vecchio.match(/^(\d+)([a-z]+)$/i)!;
      out = out.replace(new RegExp(`(?<![\\w])${m[1]}\\s?${m[2]}(?![\\w])`, "gi"), (t) => {
        sostituzioni++;
        return nuovo ? (t === t.toUpperCase() ? nuovo.toUpperCase() : nuovo) : "[TAG]";
      });
    }
  }
  const daControllare: string[] = [];
  if (/\bCUI\b/i.test(out)) daControllare.push("CUI");
  if (/vestanet/i.test(out)) daControllare.push("numero Vestanet");
  if (/\bprot(?:ocollo)?\.?\s*(?:n\.?|nr\.?)?\s*\d/i.test(out)) daControllare.push("numero di protocollo");
  if (/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(out)) daControllare.push("date");
  if (/\[CODICE FISCALE\]|\[TAG\]/.test(out)) daControllare.push("dati mancanti tra parentesi quadre");
  return { testo: out, sostituzioni, daControllare };
}
