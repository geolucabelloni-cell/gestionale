/**
 * Pagamenti scritti nelle annotazioni delle pratiche di TeamSystem.
 *
 * Le annotazioni sono una serie di blocchi: testo, poi la firma «Operatore 12.03.2023 10:22:11», poi una riga di trattini.
 * Il blocco IN CIMA (il primo) contiene i pagamenti: una riga con il preventivo («PREV 2500», «TOT 2500»,
 * «PREVENTIVO: 2500», «PROT. SPECIALE 800»…) e sotto gli acconti («ACC 500 12.03.23 contanti», «ACCONTO 500 (12/03/23)»).
 * Possono esserci più sezioni (es. «RICORSO 800» con i suoi acconti, o una penale): restano voci separate.
 * Nei blocchi successivi del diario possono comparire altri «ACC / SALDO / PAGATO»: si confrontano con la parte in cima
 * e si decide in automatico (doppione, dentro il preventivo, oltre…); i casi dubbi restano elencati e modificabili.
 * Il campo «Valore» di TeamSystem NON si usa.
 * Solo logica pura: usata nel browser (anteprima) e nelle prove.
 */

export type Sezione = "principale" | "ricorso" | "penale";
export type MetodoNota = "contanti" | "bonifico" | "pos" | "assegno" | "altro";

export type PagamentoNota = {
  /** identificativo stabile: pratica, posizione, importo (rieseguire non crea doppioni) */
  chiave: string;
  sezione: Sezione;
  tipo: "acconto" | "saldo" | "pagato";
  importo: number;
  data: string | null;
  metodo: MetodoNota;
  riga: string;
  /** dove è scritto: in cima (sicuro) o in un blocco successivo del diario */
  dove: "cima" | "diario";
  /** perché va verificato (solo per quelli «da verificare») */
  motivo?: string;
};

export type Problema = { chiave: string; messaggio: string };

export type EsitoPratica = {
  codice: string;
  /** preventivo di ogni sezione trovata in cima */
  preventivi: Partial<Record<Sezione, number>>;
  /** pagamenti in cima, e quelli del diario coerenti con il preventivo in cima: si salvano */
  pagamenti: PagamentoNota[];
  /** casi dubbi decisi in automatico (incluso sì/no, con il motivo): si possono cambiare nell'anteprima */
  scelte: (PagamentoNota & { incluso: boolean; motivo: string })[];
  /** pagamenti nel diario già presenti in cima (non si aggiungono) */
  doppioni: number;
  /** righe «pagato» che riguardano altro (bollettino, marca da bollo, kit…) */
  esclusi: number;
  /** cose strane da far controllare */
  problemi: Problema[];
};

const SEPARATORE = /^-{5,}\s*$/;
const FIRMA = /(\d{1,2})\.(\d{1,2})\.(\d{4})\s+\d{1,2}:\d{2}(?::\d{2})?\s*$/;
// date scritte nelle righe: 12.03.23, 12/03/2023, 12-3-23, anche senza anno (12/03)
const DATA = /\b(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\b/g;
const PAROLA_PAGAMENTO = /\b(acc(?:onto|onti)?\.?|sald(?:o|ato|ata|ati)|pagat[oiae]|incassat[oi])(?![a-z])/i;
const PAROLA_TESTA = /\b(prev(?:entivo|\.)?|tot(?:ale|\.)?|compenso|onorario|ricors\w*|penal\w*)(?![a-z])/i;
const NON_STUDIO =
  /bollettin|marc[ah]e?\s*da\s*bollo|\bmarca\b|\bkit\b|\bf\s?24\b|contribut|\btassa|\bposte\b|raccomandat|\bbollo\b|ticket|\bcud\b|questura\s+pagat/i;

const pad = (n: number) => String(n).padStart(2, "0");

/** Data di una riga in formato AAAA-MM-GG (anno mancante: quello di riferimento). */
function dataDa(g: string, m: string, a: string | undefined, annoRif: number | null): string | null {
  const giorno = Number(g),
    mese = Number(m);
  let anno = a ? Number(a) : annoRif;
  if (!anno) return null;
  if (anno < 100) anno += 2000;
  if (mese < 1 || mese > 12 || giorno < 1 || giorno > 31 || anno < 2000 || anno > 2100) return null;
  const d = new Date(Date.UTC(anno, mese - 1, giorno));
  if (d.getUTCMonth() !== mese - 1) return null; // es. 31/06
  return `${anno}-${pad(mese)}-${pad(giorno)}`;
}

/** Toglie date e orari, così i numeri rimasti sono importi. */
function senzaDate(riga: string) {
  return riga.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ").replace(DATA, " ");
}

/** «1.500», «1500,00», «€500», «500€», «500 euro» → 1500 / 500. */
function importo(testo: string): number | null {
  // niente numeri attaccati a «/» (date scritte male come «20013/3/26») o ad altre cifre
  const m = testo.match(/(?<![\d/])(\d{1,3}(?:\.\d{3})+|\d{1,5})(?:,(\d{1,2}))?(?![\d/])/);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, "")) + (m[2] ? Number(m[2].padEnd(2, "0")) / 100 : 0);
  return n >= 5 && n <= 50000 ? n : null;
}

/** Sopra questa cifra un pagamento non si salva da solo: lo controlla una persona (es. «PAGATO 8.000» di un decreto flussi). */
export const MASSIMO_AUTOMATICO = 5000;
const MINIMO_PREVENTIVO = 50;
const INIZIA_CON_DATA = /^\s*[-–>]*\s*\d{1,2}[./-]\d{1,2}\b/;

function metodo(riga: string): MetodoNota {
  if (/contant|cash/i.test(riga)) return "contanti";
  if (/bonific/i.test(riga)) return "bonifico";
  if (/\bpos\b|carta|bancomat|satispay|paypal/i.test(riga)) return "pos";
  if (/assegn/i.test(riga)) return "assegno";
  return "altro";
}

function sezioneDi(riga: string, corrente: Sezione): Sezione {
  if (/ricors/i.test(riga)) return "ricorso";
  if (/penal/i.test(riga)) return "penale";
  return corrente;
}

type Blocco = { righe: string[]; data: string | null };

function blocchi(annotazioni: string): Blocco[] {
  const out: Blocco[] = [];
  let cur: string[] = [];
  let data: string | null = null;
  const chiudi = () => {
    if (cur.length) out.push({ righe: cur, data });
    cur = [];
    data = null;
  };
  for (const grezza of annotazioni.replace(/\r/g, "").split("\n")) {
    const riga = grezza.trim();
    if (SEPARATORE.test(riga)) {
      chiudi();
      continue;
    }
    if (!riga) continue;
    const f = riga.match(FIRMA);
    if (f) {
      data = dataDa(f[1], f[2], f[3], null);
      const prima = riga.slice(0, f.index).trim(); // testo prima della firma sulla stessa riga? di solito è il nome dell'operatore
      if (prima && PAROLA_PAGAMENTO.test(prima)) cur.push(prima);
      continue;
    }
    cur.push(riga);
  }
  chiudi();
  return out;
}

/** Tutti i pagamenti di una riga (a volte due: «ACC 300 … ACC 200 …»). */
function pagamentiRiga(
  riga: string,
  annoRif: number | null,
  dataRif: string | null,
): { tipo: PagamentoNota["tipo"]; importo: number; data: string | null; metodo: MetodoNota }[] {
  const out: { tipo: PagamentoNota["tipo"]; importo: number; data: string | null; metodo: MetodoNota }[] = [];
  const re = new RegExp(PAROLA_PAGAMENTO.source, "gi");
  const posizioni = [...riga.matchAll(re)].map((m) => ({ i: m.index!, parola: m[1].toLowerCase() }));
  posizioni.forEach((p, k) => {
    // «ACC 500/1100» = acconto di 500 su 1100 (non una data)
    const pezzo = riga
      .slice(p.i, k + 1 < posizioni.length ? posizioni[k + 1].i : undefined)
      .replace(/(?<![\d/.])(\d{2,5})\s*\/\s*(\d{3,5})(?![\d/])/g, (t, a, b) => (Number(a) < Number(b) ? `${a} su ${b}` : t));
    const dopo = pezzo.slice(p.parola.length);
    const imp = importo(senzaDate(dopo));
    if (imp === null) return;
    // data dopo la parola («ACC 500 12.03.23») o, se manca, all'inizio della riga («12/03/23 ACC 500»)
    const trova = (t: string) => [...t.matchAll(DATA)].map((m) => dataDa(m[1], m[2], m[3], annoRif)).find(Boolean) ?? null;
    const d = trova(pezzo) ?? trova(riga.slice(0, p.i));
    out.push({
      tipo: p.parola.startsWith("acc") ? "acconto" : p.parola.startsWith("sald") ? "saldo" : "pagato",
      importo: imp,
      data: d ?? dataRif,
      metodo: metodo(pezzo),
    });
  });
  return out;
}

const giorni = (a: string | null, b: string | null) => (a && b ? Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86_400_000 : 0);

export function leggiPagamentiNote(codice: string, annotazioni: string | undefined, dataApertura: string | null, oggi: string): EsitoPratica {
  const esito: EsitoPratica = { codice, preventivi: {}, pagamenti: [], scelte: [], doppioni: 0, esclusi: 0, problemi: [] };
  const lista = blocchi(annotazioni ?? "");
  if (!lista.length) return esito;
  const annoApertura = dataApertura ? Number(dataApertura.slice(0, 4)) : null;

  // 1. blocco in cima: sezioni con preventivo e acconti
  const cima = lista[0];
  const annoCima = cima.data ? Number(cima.data.slice(0, 4)) : annoApertura;
  let sezione: Sezione = "principale";
  let n = 0;
  cima.righe.forEach((riga, i) => {
    if (PAROLA_PAGAMENTO.test(riga)) {
      if (/pagat/i.test(riga) && NON_STUDIO.test(riga)) return void esito.esclusi++;
      sezione = sezioneDi(riga, sezione);
      for (const p of pagamentiRiga(riga, annoCima, cima.data ?? dataApertura)) {
        const voce: PagamentoNota = { chiave: `${codice}:c${n++}`, sezione, ...p, riga, dove: "cima" };
        if (p.importo > MASSIMO_AUTOMATICO)
          esito.scelte.push({ ...voce, incluso: false, motivo: `oltre ${MASSIMO_AUTOMATICO} €: probabilmente non è un pagamento allo studio` });
        else esito.pagamenti.push(voce);
      }
      return;
    }
    const imp = importo(senzaDate(riga));
    if (imp === null || imp < MINIMO_PREVENTIVO) return;
    // riga di testa: «PREV 2500», «RICORSO 800», o la prima riga con un importo («PROT. SPECIALE 800»), mai una riga di diario datata
    if (PAROLA_TESTA.test(riga) || ((i === 0 || Object.keys(esito.preventivi).length === 0) && !INIZIA_CON_DATA.test(riga))) {
      const s = /ricors/i.test(riga) ? "ricorso" : /penal/i.test(riga) ? "penale" : "principale";
      if (esito.preventivi[s] !== undefined && esito.preventivi[s] !== imp)
        esito.problemi.push({
          chiave: `${codice}:p${i}`,
          messaggio: `Due preventivi diversi per la stessa voce (${esito.preventivi[s]} e ${imp}): «${riga}». Tengo il primo.`,
        });
      else esito.preventivi[s] = imp;
      sezione = s;
    }
  });

  // 1b. preventivo non scritto in cima: si cerca più avanti nel diario («PREV 2500», «TOT 2500»)
  if (!Object.keys(esito.preventivi).length)
    for (const b of lista.slice(1))
      for (const riga of b.righe) {
        if (PAROLA_PAGAMENTO.test(riga) || !PAROLA_TESTA.test(riga)) continue;
        const imp = importo(senzaDate(riga));
        if (imp === null || imp < MINIMO_PREVENTIVO) continue;
        const s = /ricors/i.test(riga) ? "ricorso" : /penal/i.test(riga) ? "penale" : "principale";
        esito.preventivi[s] ??= imp;
      }

  // 2. blocchi successivi: confronto con la parte in cima, decisione automatica per ogni pagamento
  const dalDiario: PagamentoNota[] = [];
  lista.slice(1).forEach((b, bi) => {
    const anno = b.data ? Number(b.data.slice(0, 4)) : annoCima;
    b.righe.forEach((riga, ri) => {
      if (!PAROLA_PAGAMENTO.test(riga)) return;
      if (/pagat/i.test(riga) && NON_STUDIO.test(riga)) return void esito.esclusi++;
      pagamentiRiga(riga, anno, b.data).forEach((p, k) => {
        const voce: PagamentoNota = { chiave: `${codice}:d${bi}-${ri}-${k}`, sezione: sezioneDi(riga, "principale"), ...p, riga, dove: "diario" };
        // già scritto (stesso importo, data vicina o mancante): doppione
        const uguale = [...esito.pagamenti, ...dalDiario].some((c) => c.importo === p.importo && (giorni(c.data, p.data) <= 7 || !c.data || !p.data));
        if (uguale) return void esito.doppioni++;
        dalDiario.push(voce);
      });
    });
  });
  const inCima = esito.pagamenti.slice();
  const sommaVoce: Partial<Record<Sezione, number>> = {};
  for (const v of dalDiario.sort((a, b) => (a.data ?? "").localeCompare(b.data ?? ""))) {
    const prev = esito.preventivi[v.sezione];
    const gia = (sommaVoce[v.sezione] ??= esito.pagamenti.filter((p) => p.sezione === v.sezione).reduce((t, p) => t + p.importo, 0));
    const salva = (motivo: string | null) => {
      sommaVoce[v.sezione] = gia + v.importo;
      if (motivo) esito.scelte.push({ ...v, incluso: true, motivo });
      else esito.pagamenti.push(v);
    };
    if (v.importo > MASSIMO_AUTOMATICO)
      esito.scelte.push({ ...v, incluso: false, motivo: `oltre ${MASSIMO_AUTOMATICO} €: probabilmente non è un pagamento allo studio` });
    else if (prev === undefined) salva(v.tipo === "pagato" ? "«pagato» in una pratica senza preventivo: salvato" : null);
    else if (gia + v.importo <= prev + 0.5)
      salva(null); // dentro il preventivo
    else if (inCima.some((c) => c.importo === v.importo && c.sezione === v.sezione))
      esito.scelte.push({ ...v, incluso: false, motivo: `stesso importo già scritto in cima (con un'altra data): probabile doppione` });
    else salva(`oltre il preventivo (${gia} € già pagati su ${prev} €): salvato comunque`);
  }

  // 3. cose strane da far controllare
  const totPrev = Object.values(esito.preventivi).reduce((s, x) => s + (x ?? 0), 0);
  const salvati = [...esito.pagamenti, ...esito.scelte.filter((x) => x.incluso)];
  const totPag = salvati.reduce((s, p) => s + p.importo, 0);
  if (salvati.length && !totPrev)
    esito.problemi.push({
      chiave: `${codice}:senza-prev`,
      messaggio: `Pagamenti per ${totPag} € ma nessun preventivo: il compenso della pratica resta vuoto.`,
    });
  if (totPrev && totPag > totPrev + 0.5) esito.problemi.push({ chiave: `${codice}:oltre`, messaggio: `Pagato ${totPag} € su un preventivo di ${totPrev} €.` });
  for (const p of salvati) if (p.data && p.data > oggi) esito.problemi.push({ chiave: p.chiave, messaggio: `Data nel futuro (${p.data}): «${p.riga}».` });
  return esito;
}
