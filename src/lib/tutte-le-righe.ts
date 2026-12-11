/**
 * Supabase restituisce al massimo 1000 righe per richiesta: per elenchi che possono essere più lunghi
 * si chiedono a pagine finché finiscono. `pagina(da, a)` deve restituire la stessa query con .range(da, a)
 * e un ordinamento stabile (es. per id), altrimenti le pagine possono saltare o ripetere righe.
 */
export async function tutteLeRighe<T>(
  pagina: (da: number, a: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  blocco = 1000,
): Promise<T[]> {
  const out: T[] = [];
  for (let da = 0; ; da += blocco) {
    const { data, error } = await pagina(da, da + blocco - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < blocco) return out;
  }
}

/** Divide un elenco lungo (es. codici da cercare con .in()) in pezzi gestibili. */
export function aPezzi<T>(xs: T[], n = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
