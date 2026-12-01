/** Importi in euro: formattazione, lettura da testo e importo in lettere per le ricevute. */

const FORMATO = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });

export function euro(n: number | string | null | undefined) {
  if (n === null || n === undefined || n === "") return "—";
  return FORMATO.format(Number(n));
}

/** "1.250,50" | "1250.5" | "€ 150" → 1250.5 ; null se non valido */
export function leggiImporto(s: string | null | undefined): number | null {
  if (!s) return null;
  let t = s.replace(/[€\s]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); // 1.250 → 1250
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const UNITA = ["", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci", "undici", "dodici", "tredici", "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove"];
const DECINE = ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];

function sotto100(n: number) {
  if (n < 20) return UNITA[n];
  const d = DECINE[Math.floor(n / 10)];
  const u = n % 10;
  if (u === 0) return d;
  return (u === 1 || u === 8 ? d.slice(0, -1) : d) + UNITA[u]; // ventuno, ventotto
}

function sotto1000(n: number) {
  const c = Math.floor(n / 100);
  const r = n % 100;
  let s = c === 0 ? "" : c === 1 ? "cento" : UNITA[c] + "cento";
  if (c > 0 && Math.floor(r / 10) === 8) s = s.slice(0, -1); // centottanta
  return s + sotto100(r);
}

/** 1250.5 → "milleduecentocinquanta/50" (formato usato su assegni e ricevute) */
export function importoInLettere(importo: number) {
  const intero = Math.floor(importo + 1e-9);
  const cent = Math.round((importo - intero) * 100);
  const parti: string[] = [];
  const milioni = Math.floor(intero / 1_000_000);
  const migliaia = Math.floor((intero % 1_000_000) / 1000);
  const resto = intero % 1000;
  if (milioni) parti.push(milioni === 1 ? "unmilione" : sotto1000(milioni) + "milioni");
  if (migliaia) parti.push(migliaia === 1 ? "mille" : sotto1000(migliaia) + "mila");
  if (resto) parti.push(sotto1000(resto));
  const lettere = parti.join("") || "zero";
  return `${lettere}/${String(cent).padStart(2, "0")}`;
}

export const METODI_PAGAMENTO: Record<string, string> = {
  contanti: "Contanti",
  pos: "Carta / POS",
  bonifico: "Bonifico",
  assegno: "Assegno",
  altro: "Altro",
};
