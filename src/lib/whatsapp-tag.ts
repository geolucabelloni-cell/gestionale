/**
 * Tag dello studio scritti nel nome del contatto WhatsApp/Callbell, es. «2438ss /ABOELNAGA YAHIA/PROT SPEC» → ["2438ss"].
 * Logica pura (usata dal server e nelle prove).
 */
export function tagDalNome(nome: string | null | undefined): string[] {
  if (!nome) return [];
  const out = new Set<string>();
  for (const m of nome.matchAll(/(?<![\p{L}\d])(\d{2,5})\s?([a-z]{1,3})(?![\p{L}\d])/giu)) out.add(`${m[1]}${m[2]}`.toLowerCase());
  return [...out];
}

/** Parole del nome del contatto, per confrontarle con cognome e nome del cliente. */
export function paroleDelNome(nome: string | null | undefined): Set<string> {
  return new Set(
    (nome ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((p) => p.length >= 3),
  );
}

/** Il cognome del cliente (tutte le sue parole) compare nel nome del contatto. */
export function cognomeNelNome(cognome: string, nomeContatto: string | null | undefined) {
  const parole = paroleDelNome(nomeContatto);
  const pezzi = [...paroleDelNome(cognome)];
  return pezzi.length > 0 && pezzi.every((p) => parole.has(p));
}
