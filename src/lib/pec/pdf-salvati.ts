/**
 * PEC salvate dallo studio come PDF con lo stesso nome:
 *   «RICHIESTA_APPUNTAMENTO_…_HACHCHADI.pdf»                → l'invio
 *   «ACCETTAZIONE_RICHIESTA_APPUNTAMENTO_…_HACHCH.pdf»       → ricevuta di accettazione (nome a volte tagliato)
 *   «CONSEGNA_RICHIESTA_APPUNTAMENTO_…_HACHCHADI_.pdf»       → ricevuta di consegna
 * Qui si riconoscono le ricevute e si trova l'invio con lo stesso nome. Logica pura.
 */
const PREFISSO_RICEVUTA =
  /^(?:ricevuta[_\s-]*(?:di[_\s-]*)?)?(accettazione|non[_\s-]*accettazione|avvenuta[_\s-]*consegna|mancata[_\s-]*consegna|consegna)(?:[_\s-]+|$)/i;

/** «accettazione», «consegna», «mancata consegna»… se il nome del file è una ricevuta, altrimenti null. */
export function tipoRicevuta(nome: string): string | null {
  const m = nome.trim().match(PREFISSO_RICEVUTA);
  return m
    ? m[1]
        .toLowerCase()
        .replace(/[_\s-]+/g, " ")
        .replace("avvenuta ", "")
    : null;
}

/** Nome «di base» senza estensione e senza il prefisso della ricevuta, per confrontare i file. */
export function baseNome(nome: string) {
  return nome
    .replace(/\.(pdf|eml|p7m)$/i, "")
    .replace(PREFISSO_RICEVUTA, "")
    .toLowerCase()
    .replace(/[_\s.-]+/g, " ")
    .trim();
}

const LUNGHEZZA_MINIMA = 15; // sotto questa lunghezza due nomi «che iniziano uguale» non bastano

/** Stesso documento se un nome di base è l'inizio dell'altro (i nomi lunghi vengono tagliati in modo diverso). */
export function stessoNome(a: string, b: string) {
  const x = baseNome(a),
    y = baseNome(b);
  if (!x || !y) return false;
  const [corto, lungo] = x.length <= y.length ? [x, y] : [y, x];
  return corto.length >= LUNGHEZZA_MINIMA && lungo.startsWith(corto);
}

export type FilePec = { id: string; nome: string; data: string; cartella: string; folder_id?: string | null };
export type Invio<T extends FilePec> = T & { ricevute: string[] };

/**
 * Raggruppa: per ogni ricevuta trova l'invio con lo stesso nome (preferendo la stessa cartella e la data più vicina).
 * Restituisce gli invii (con le ricevute trovate), gli altri file e le ricevute senza invio.
 */
export function raggruppaPec<T extends FilePec>(files: T[]): { invii: Invio<T>[]; altri: T[]; ricevuteSole: (T & { tipo: string })[] } {
  const ricevute = files.flatMap((f) => {
    const tipo = tipoRicevuta(f.nome);
    return tipo ? [{ ...f, tipo }] : [];
  });
  const normali = files.filter((f) => !tipoRicevuta(f.nome));
  const perInvio = new Map<string, string[]>();
  const ricevuteSole: (T & { tipo: string })[] = [];
  for (const r of ricevute) {
    const candidati = normali.filter((n) => stessoNome(n.nome, r.nome));
    if (!candidati.length) {
      ricevuteSole.push(r);
      continue;
    }
    const distanza = (n: T) => (n.folder_id === r.folder_id ? 0 : 1e13) + Math.abs(new Date(n.data).getTime() - new Date(r.data).getTime());
    const scelto = candidati.sort((a, b) => distanza(a) - distanza(b))[0];
    perInvio.set(scelto.id, [...(perInvio.get(scelto.id) ?? []), r.tipo]);
  }
  const ORDINE = ["accettazione", "non accettazione", "consegna", "mancata consegna"];
  const invii = normali
    .filter((n) => perInvio.has(n.id))
    .map((n) => ({ ...n, ricevute: [...new Set(perInvio.get(n.id))].sort((a, b) => ORDINE.indexOf(a) - ORDINE.indexOf(b)) }));
  return { invii, altri: normali.filter((n) => !perInvio.has(n.id)), ricevuteSole };
}

/** Il testo letto da un PDF è quello di una ricevuta del gestore (non della PEC inviata)? */
export function sembraRicevuta(testo: string) {
  return /ricevuta\s+di\s+(?:avvenuta\s+)?(?:accettazione|consegna)|è\s+stato\s+(?:accettato|consegnato)|avviso\s+di\s+(?:mancata|non)\s+(?:consegna|accettazione)/i.test(
    testo,
  );
}

/** Dalla ricevuta: oggetto e destinatario della PEC a cui si riferisce (il testo non c'è). */
export function datiDaRicevuta(testo: string): { oggetto: string; destinatario: string | null } {
  const t = testo.replace(/\s+/g, " ");
  const oggetto = t.match(/il\s+messaggio\s*["«“](.+?)["»”]/i)?.[1]?.trim() ?? "";
  const destinatario = t.match(/(?:indirizzato\s+a|destinatari[oa]?)\s*:?\s*["«“]?\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i)?.[1]?.toLowerCase() ?? null;
  return { oggetto, destinatario };
}
