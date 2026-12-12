/**
 * Lettura del backup di TeamSystem (cartella "dati" con i CSV + cartella "documenti/<pratica>/<codice>_<nome>").
 * Solo logica pura: usata nel browser durante l'importazione e nei test.
 */
import { dataIso } from "@/lib/importazione";
import { normalizzaTelefono } from "@/lib/telefono";
import type { RigaTag } from "@/lib/tag-teamsystem";

export type Riga = Record<string, string | undefined>;

// ---------------------------------------------------------------------
// Nomi
// ---------------------------------------------------------------------
const senzaAccenti = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Chiave del cliente indipendente da ordine, maiuscole e accenti: "GASHI ARDIONIS" = "Ardionis Gashi". */
export function chiaveNome(nome: string) {
  return senzaAccenti(nome)
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

/** "ROSSI MARIA GRAZIA" → "Rossi Maria Grazia" */
export function capitalizza(s: string) {
  return s
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, l: string) => sep + l.toUpperCase())
    .trim();
}

const VOCALI = "AEIOU";
const lettere = (s: string) =>
  senzaAccenti(s)
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
const consonanti = (s: string) => [...lettere(s)].filter((c) => !VOCALI.includes(c));
const vocali = (s: string) => [...lettere(s)].filter((c) => VOCALI.includes(c));

/** Le 3 lettere del codice fiscale ricavate dal cognome. */
export function cfCognome(cognome: string) {
  return [...consonanti(cognome), ...vocali(cognome), "X", "X", "X"].slice(0, 3).join("");
}

/** Le 3 lettere del codice fiscale ricavate dal nome (con la regola delle 4 consonanti). */
export function cfNome(nome: string) {
  const c = consonanti(nome);
  if (c.length >= 4) return c[0] + c[2] + c[3];
  return [...c, ...vocali(nome), "X", "X", "X"].slice(0, 3).join("");
}

export type OrdineNomi = "cognome_nome" | "nome_cognome";

/**
 * Divide il nominativo in cognome e nome. Se c'è il codice fiscale prova tutte le divisioni possibili
 * e sceglie quella coerente con le prime 6 lettere; altrimenti usa l'ordine indicato.
 */
export function separaNome(
  nominativo: string,
  codiceFiscale: string | null | undefined,
  ordine: OrdineNomi,
): { cognome: string; nome: string; daCodiceFiscale: boolean } {
  const parti = nominativo.trim().split(/\s+/).filter(Boolean);
  if (parti.length < 2) return { cognome: capitalizza(parti[0] ?? "?"), nome: "-", daCodiceFiscale: false };
  const cf = (codiceFiscale ?? "").toUpperCase().replace(/\s/g, "");
  if (/^[A-Z]{6}/.test(cf)) {
    for (let k = 1; k < parti.length; k++) {
      for (const [cog, nom] of [
        [parti.slice(0, k), parti.slice(k)],
        [parti.slice(parti.length - k), parti.slice(0, parti.length - k)],
      ]) {
        if (cfCognome(cog.join("")) === cf.slice(0, 3) && cfNome(nom.join("")) === cf.slice(3, 6)) {
          return { cognome: capitalizza(cog.join(" ")), nome: capitalizza(nom.join(" ")), daCodiceFiscale: true };
        }
      }
    }
  }
  return ordine === "cognome_nome"
    ? { cognome: capitalizza(parti[0]), nome: capitalizza(parti.slice(1).join(" ")), daCodiceFiscale: false }
    : { cognome: capitalizza(parti[parti.length - 1]), nome: capitalizza(parti.slice(0, -1).join(" ")), daCodiceFiscale: false };
}

/** Il campo "Clienti" delle pratiche può contenere più nomi. */
export function nomiClienti(campo: string | undefined) {
  return (campo ?? "")
    .split(/\s*[,;|]\s*|\s+-\s+|\n/)
    .map((s) => s.trim())
    .filter((s) => s && chiaveNome(s));
}

// ---------------------------------------------------------------------
// Date e annotazioni
// ---------------------------------------------------------------------
/** Data TeamSystem → "YYYY-MM-DD"; la data fittizia 01/01/1970 vale "nessuna data". */
export function dataTS(s: string | undefined) {
  const d = dataIso(s?.trim());
  return d && d > "1971-01-01" ? d : null;
}

const INIZIO_DATATO = /^\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})\s*[-:–]?\s*/;

/**
 * Le annotazioni di TeamSystem sono uno storico in un unico testo, con righe che iniziano con una data
 * ("14.01.22 APERTURA PRATICA €800"). Le divide in note separate, una per data.
 * Il testo che precede la prima data va in una nota con la data di riserva.
 */
export function dividiAnnotazioni(testo: string | undefined, dataRiserva: string | null): { data: string | null; testo: string }[] {
  const t = (testo ?? "").replace(/\r/g, "").trim();
  if (!t) return [];
  const note: { data: string | null; testo: string[] }[] = [];
  for (const riga of t.split("\n")) {
    const m = riga.match(INIZIO_DATATO);
    const data = m ? dataTS(m[1]) : null;
    if (data) note.push({ data, testo: [riga.slice(m![0].length)] });
    else if (note.length) note[note.length - 1].testo.push(riga);
    else note.push({ data: dataRiserva, testo: [riga] });
  }
  return note.map((n) => ({ data: n.data, testo: n.testo.join("\n").trim() })).filter((n) => n.testo);
}

// ---------------------------------------------------------------------
// Documenti
// ---------------------------------------------------------------------
/** "2375/documenti/97/1782_PASSAPORTO_ADHAM.pdf" → { cartella: "97", codice: "1782", nome: "PASSAPORTO_ADHAM.pdf" } */
export function leggiPercorsoDocumento(percorso: string) {
  const m = percorso.match(/(?:^|\/)documenti\/([^/]+)\/(?:.*\/)?(\d+)_([^/]+)$/i);
  if (!m) return null;
  return { cartella: m[1], codice: m[2], nome: m[3] };
}

/** Ricevute PEC automatiche (accettazione / avvenuta consegna): si possono escludere dall'importazione. */
export function isRicevutaPec(nome: string) {
  return /(^|[_\s-])(accettazione|consegna|acc)([_\s.-]|$)|ricevuta[_\s]di[_\s](avvenuta|accettazione|consegna)/i.test(nome) && !/^pec[_\s]/i.test(nome);
}

/** File da non importare mai (programmi, download incompleti, file di sistema). */
export function daEscludere(nome: string) {
  return /\.(exe|crdownload|tmp|lnk|db|ini|ds_store)$/i.test(nome) || nome.startsWith(".");
}

export function tipoMime(nome: string) {
  const ext = nome.toLowerCase().match(/\.([a-z0-9]+)_?$/)?.[1] ?? "";
  const mappa: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    jfif: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    tif: "image/tiff",
    tiff: "image/tiff",
    heic: "image/heic",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    odt: "application/vnd.oasis.opendocument.text",
    rtf: "application/rtf",
    txt: "text/plain",
    csv: "text/csv",
    xml: "application/xml",
    html: "text/plain", // mai servito come pagina web
    eml: "message/rfc822",
    msg: "application/vnd.ms-outlook",
    p7m: "application/pkcs7-mime",
    zip: "application/zip",
    pages: "application/octet-stream",
  };
  return mappa[ext] ?? "application/octet-stream";
}

// ---------------------------------------------------------------------
// Modello completo del backup
// ---------------------------------------------------------------------
export type ClienteTS = {
  chiave: string;
  nominativo: string;
  cognome: string;
  nome: string;
  daCodiceFiscale: boolean;
  data_nascita: string | null;
  luogo_nascita: string | null;
  codice_fiscale: string | null;
  sesso: "M" | "F" | null;
  indirizzo: string | null;
  citta: string | null;
  cap: string | null;
  telefono: string | null;
  email: string | null;
  passaporto_numero: string | null;
  note_generali: string | null;
  soloDaPratiche: boolean;
  /** etichette dal file dei tag di TeamSystem (facoltativo) */
  tags?: string[];
};
/** Nome nelle pratiche che non corrisponde con certezza a una sola anagrafica. */
export type DubbioTS = {
  nome: string;
  base: string;
  motivo: "omonimi" | "simile";
  candidati: { chiave: string; descrizione: string }[];
  /** chiave del cliente proposto, oppure "nuovo" */
  suggerito: string;
};
/** Decisioni sui dubbi: nome normalizzato → chiave cliente oppure "nuovo". */
export type ScelteAbbinamento = Record<string, string>;
export type PraticaTS = {
  codice: string;
  chiaveCliente: string;
  tipo: string;
  stato: string;
  data_apertura: string | null;
  riferimento: string | null;
  descrizione: string | null;
  compenso: number | null;
};
export type NotaTS = { codice: string; chiaveCliente: string; data: string; testo: string; codicePratica?: string | null };
export type ImpegnoTS = {
  codice: string;
  chiaveCliente: string | null;
  codicePratica: string | null;
  tipo: "attivita" | "appuntamento";
  titolo: string;
  data: string | null;
  ora: string | null;
  durata: number;
  fatto: boolean;
  importante: boolean;
  descrizione: string | null;
};
export type PagamentoTS = {
  codice: string;
  chiaveCliente: string;
  codicePratica: string | null;
  data: string;
  importo: number;
  metodo: string;
  descrizione: string;
};
export type DocInfo = { codicePratica: string | null; chiaveCliente: string | null; titolo: string | null; data: string | null };

const v = (r: Riga, k: string) => {
  const s = r[k]?.trim();
  return s ? s : null;
};
const numero = (s: string | null) => {
  if (!s) return 0;
  const n = Number(
    s
      .replace(/\s/g, "")
      .replace(/\.(?=\d{3}(\D|$))/g, "")
      .replace(",", "."),
  );
  return Number.isFinite(n) ? n : 0;
};
const STATI: Record<string, string> = {
  aperta: "aperta",
  chiusa: "archiviata",
  archiviata: "archiviata",
  annullata: "archiviata",
  "solo consulenza": "archiviata",
  videoconsulenza: "archiviata",
  sospesa: "in_lavorazione",
  "in corso": "in_lavorazione",
};
const METODI: Record<string, string> = {
  contanti: "contanti",
  bonifico: "bonifico",
  assegno: "assegno",
  pos: "pos",
  bancomat: "pos",
  carta: "pos",
  "carta di credito": "pos",
};

/** Somiglianza tra due nomi normalizzati (0–1): distanza di modifica o nome contenuto nell'altro (es. secondo nome mancante). */
export function somiglianzaNomi(a: string, b: string) {
  if (a === b) return 1;
  const ta = a.split(" "),
    tb = b.split(" ");
  const contenuto = ta.length >= 2 && tb.length >= 2 && (ta.every((t) => tb.includes(t)) || tb.every((t) => ta.includes(t)));
  const n = a.length,
    m = b.length;
  let prec = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prec[j] + 1, cur[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prec = cur;
  }
  const lev = 1 - prec[m] / Math.max(n, m);
  return Math.max(lev, contenuto ? 0.9 : 0);
}

export function costruisciModello(
  csv: { anagrafiche: Riga[]; pratiche: Riga[]; documenti: Riga[]; impegni: Riga[]; movimenti: Riga[]; esportazione?: Riga[]; tag?: RigaTag[] },
  ordine: OrdineNomi,
  oggi: string,
  scelte: ScelteAbbinamento = {},
) {
  const clienti = new Map<string, ClienteTS>();
  const omonimi = new Map<string, string[]>(); // nome normalizzato → chiavi dei clienti con quel nome
  const perParola = new Map<string, Set<string>>(); // parola del nome → nomi normalizzati (per cercare nomi simili)
  const avvisi: string[] = [];
  const dubbi = new Map<string, DubbioTS>();

  const registra = (c: ClienteTS, base: string) => {
    clienti.set(c.chiave, c);
    omonimi.set(base, [...(omonimi.get(base) ?? []), c.chiave]);
    for (const t of base.split(" ")) perParola.set(t, (perParola.get(t) ?? new Set()).add(base));
  };
  const chiaveLibera = (base: string) => {
    if (!clienti.has(base)) return base;
    let i = 2;
    while (clienti.has(`${base}#${i}`)) i++;
    return `${base}#${i}`;
  };
  /** stessa persona? (codice fiscale o data di nascita, se presenti in entrambi, devono coincidere) */
  const stessaPersona = (c: ClienteTS, cf: string | null, nascita: string | null) =>
    (!cf || !c.codice_fiscale || c.codice_fiscale === cf) && (!nascita || !c.data_nascita || c.data_nascita === nascita);
  const descrivi = (c: ClienteTS) =>
    [c.cognome + " " + c.nome, c.data_nascita ? `nato/a ${c.data_nascita}` : null, c.codice_fiscale, c.telefono ? "+" + c.telefono : null]
      .filter(Boolean)
      .join(" · ");

  // 1. anagrafiche del backup
  const chiaveRigaAnagrafica: (string | null)[] = [];
  for (const r of csv.anagrafiche) {
    const nominativo = v(r, "Nome");
    const base = nominativo ? chiaveNome(nominativo) : "";
    if (!nominativo || !base) {
      if (v(r, "Annotazioni")) avvisi.push(`Anagrafica senza nome con annotazioni: «${v(r, "Annotazioni")!.slice(0, 80)}…»`);
      chiaveRigaAnagrafica.push(null);
      continue;
    }
    const cfGrezzo = v(r, "Codice fiscale")?.toUpperCase() ?? null;
    const cf = cfGrezzo && /^[A-Z0-9]{16}$/.test(cfGrezzo) ? cfGrezzo : null;
    const nascita = dataTS(r["Data di nascita"]);
    const uguale = (omonimi.get(base) ?? []).map((k) => clienti.get(k)!).find((c) => stessaPersona(c, cf, nascita));
    if (uguale) {
      avvisi.push(`Anagrafica ripetuta: ${nominativo} (unita alla precedente)`);
      chiaveRigaAnagrafica.push(uguale.chiave);
      continue;
    }
    if (omonimi.has(base)) avvisi.push(`Omonimi: ${nominativo} – persone diverse (codice fiscale o data di nascita diversi), tenute separate`);
    const chiave = chiaveLibera(base);
    registra(
      {
        chiave,
        nominativo,
        ...separaNome(nominativo, cf, ordine),
        data_nascita: nascita,
        luogo_nascita: v(r, "Luogo di nascita"),
        codice_fiscale: cf,
        sesso: null,
        indirizzo: v(r, "Indirizzo"),
        citta: v(r, "Città"),
        cap: v(r, "CAP"),
        telefono: normalizzaTelefono(v(r, "Cellulare(1)") ?? v(r, "Cellulare(2)") ?? v(r, "Telefono casa") ?? v(r, "Telefono ufficio")),
        email: v(r, "Email")?.toLowerCase() ?? null,
        passaporto_numero: null,
        note_generali: null,
        soloDaPratiche: false,
      },
      base,
    );
    chiaveRigaAnagrafica.push(chiave);
  }

  // 2. file «ExportAnagrafiche» (facoltativo): cognome e nome separati, sesso, documento, codice TeamSystem
  let arricchite = 0,
    aggiunte = 0;
  const notePerNuoveDaExport: { chiave: string; testo: string }[] = [];
  const perCodiceTS = new Map<string, string>(); // codice anagrafica TeamSystem → chiave cliente
  for (const r of csv.esportazione ?? []) {
    const cognome = v(r, "Cognome");
    const nome = v(r, "Nome");
    const denominazione = v(r, "Denominazione") ?? [cognome, nome].filter(Boolean).join(" ");
    const base = denominazione ? chiaveNome(denominazione) : "";
    if (!base) continue;
    const cfGrezzo = v(r, "C.F.")?.toUpperCase() ?? null;
    const cf = cfGrezzo && /^[A-Z0-9]{16}$/.test(cfGrezzo) ? cfGrezzo : null;
    const nascita = dataTS(r["Data di nascita"]);
    const sesso = /^m/i.test(v(r, "Sesso") ?? "") ? "M" : /^f/i.test(v(r, "Sesso") ?? "") ? "F" : null;
    const telefono = normalizzaTelefono(v(r, "Cellulare") ?? v(r, "Telefono"));
    const passaporto = /passap|passport/i.test(v(r, "Tipo documento") ?? "") ? v(r, "Numero documento") : null;
    const codiceTS = v(r, "Codice");
    let c = (omonimi.get(base) ?? []).map((k) => clienti.get(k)!).find((x) => stessaPersona(x, cf, nascita));
    if (!c) {
      const chiave = chiaveLibera(base);
      c = {
        chiave,
        nominativo: denominazione,
        ...separaNome(denominazione, cf, ordine),
        data_nascita: null,
        luogo_nascita: null,
        codice_fiscale: null,
        sesso: null,
        indirizzo: null,
        citta: null,
        cap: null,
        telefono: null,
        email: null,
        passaporto_numero: null,
        note_generali: null,
        soloDaPratiche: false,
      };
      registra(c, base);
      aggiunte++;
      if (v(r, "Annotazioni")) notePerNuoveDaExport.push({ chiave, testo: v(r, "Annotazioni")! });
    } else arricchite++;
    if (cognome && nome) Object.assign(c, { cognome: capitalizza(cognome), nome: capitalizza(nome), daCodiceFiscale: true });
    c.codice_fiscale ??= cf;
    c.data_nascita ??= nascita;
    c.luogo_nascita ??= v(r, "Luogo di nascita");
    c.sesso ??= sesso;
    c.telefono ??= telefono;
    c.indirizzo ??= v(r, "Indirizzo");
    c.citta ??= v(r, "Città");
    c.cap ??= v(r, "Cap");
    c.email ??= v(r, "Email")?.toLowerCase() ?? null;
    c.passaporto_numero ??= passaporto;
    if (codiceTS) perCodiceTS.set(codiceTS, c.chiave);
    if (codiceTS && !c.note_generali?.includes("Codice anagrafica TeamSystem"))
      c.note_generali = [c.note_generali, `Codice anagrafica TeamSystem: ${codiceTS}`].filter(Boolean).join("\n");
  }
  if (csv.esportazione?.length) avvisi.unshift(`File anagrafiche: ${arricchite} clienti completati, ${aggiunte} clienti aggiunti`);

  // 3. abbinamento dei nomi scritti nelle pratiche (e negli altri fogli) ai clienti
  const creaDaNome = (nominativo: string, base: string) => {
    const chiave = chiaveLibera(base);
    registra(
      {
        chiave,
        nominativo,
        ...separaNome(nominativo, null, ordine),
        data_nascita: null,
        luogo_nascita: null,
        codice_fiscale: null,
        sesso: null,
        indirizzo: null,
        citta: null,
        cap: null,
        telefono: null,
        email: null,
        passaporto_numero: null,
        note_generali: null,
        soloDaPratiche: true,
      },
      base,
    );
    return chiave;
  };
  const daNomi = new Map<string, string>(); // stessa decisione per lo stesso nome in tutti i fogli
  const anagraficheIniziali = new Set(omonimi.keys());
  const risolvi = (nominativo: string) => {
    const base = chiaveNome(nominativo);
    if (daNomi.has(base)) return daNomi.get(base)!;
    const lista = omonimi.get(base) ?? [];
    let decisione: string;
    if (lista.length === 1) decisione = lista[0];
    else {
      let dubbio: DubbioTS | null = null;
      if (lista.length > 1) {
        dubbio = {
          nome: nominativo,
          base,
          motivo: "omonimi",
          candidati: lista.map((k) => ({ chiave: k, descrizione: descrivi(clienti.get(k)!) })),
          suggerito: lista[0],
        };
      } else {
        // nomi simili tra le anagrafiche (refusi, secondo nome mancante…)
        const visti = new Set<string>();
        for (const t of base.split(" ")) for (const b of perParola.get(t) ?? []) if (anagraficheIniziali.has(b)) visti.add(b);
        const simili = [...visti]
          .map((b) => ({ b, s: somiglianzaNomi(base, b) }))
          .filter((x) => x.s >= 0.85)
          .sort((x, y) => y.s - x.s)
          .slice(0, 3);
        if (simili.length) {
          const candidati = simili.flatMap((x) => (omonimi.get(x.b) ?? []).map((k) => ({ chiave: k, descrizione: descrivi(clienti.get(k)!) })));
          dubbio = {
            nome: nominativo,
            base,
            motivo: "simile",
            candidati,
            suggerito: simili[0].s >= 0.9 && (omonimi.get(simili[0].b) ?? []).length === 1 ? omonimi.get(simili[0].b)![0] : "nuovo",
          };
        }
      }
      if (dubbio) dubbi.set(base, dubbio);
      const scelta = scelte[base] ?? dubbio?.suggerito ?? "nuovo";
      decisione = scelta !== "nuovo" && clienti.has(scelta) ? scelta : creaDaNome(nominativo, base);
    }
    daNomi.set(base, decisione);
    return decisione;
  };

  // annotazioni dell'anagrafica → note del diario (data della prima pratica, se c'è)
  const note: NotaTS[] = [];
  const pratiche = new Map<string, PraticaTS>();
  const primaData = new Map<string, string>();
  for (const r of csv.pratiche) {
    const codice = v(r, "Codice pratica");
    const nomi = nomiClienti(r["Clienti"]);
    if (!codice || !nomi.length) {
      if (codice) avvisi.push(`Pratica ${codice} senza cliente: non importata`);
      continue;
    }
    const chiaveCliente = risolvi(nomi[0]); // il primo cliente è l'intestatario
    const data = dataTS(r["Data apertura"]);
    if (data && (!primaData.has(chiaveCliente) || data < primaData.get(chiaveCliente)!)) primaData.set(chiaveCliente, data);
    const tipo = v(r, "Oggetto") ?? v(r, "Tipologia") ?? "Pratica";
    const rif = [v(r, "Codice archivio") ? `archivio ${v(r, "Codice archivio")}` : null, v(r, "R.G.") && v(r, "R.G.") !== "0/0" ? `R.G. ${v(r, "R.G.")}` : null]
      .filter(Boolean)
      .join(" – ");
    const statoTS = (v(r, "Stato") ?? "").toLowerCase();
    const stato = STATI[statoTS] ?? "aperta";
    pratiche.set(codice, {
      codice,
      chiaveCliente,
      tipo: tipo.slice(0, 200),
      stato,
      data_apertura: data,
      riferimento: rif || null,
      descrizione:
        [
          v(r, "Tipologia"),
          v(r, "Autorità"),
          v(r, "Avvocato") ? `Avvocato: ${v(r, "Avvocato")}` : null,
          nomi.length > 1 ? `Altri clienti: ${nomi.slice(1).join(", ")}` : null,
          statoTS && !["aperta", "chiusa", "archiviata"].includes(statoTS) ? `Stato TeamSystem: ${v(r, "Stato")}` : null,
        ]
          .filter(Boolean)
          .join(" · ") || null,
      // il «Valore» di TeamSystem non è il compenso: il compenso viene dal preventivo scritto in cima alle note (passo 5)
      compenso: null,
    });
    dividiAnnotazioni(r["Annotazioni"], data ?? oggi).forEach((n, i) =>
      note.push({ codice: `p${codice}-${i}`, chiaveCliente, data: n.data ?? data ?? oggi, testo: `[${tipo}] ${n.testo}`, codicePratica: codice }),
    );
  }
  csv.anagrafiche.forEach((r, idx) => {
    const ann = v(r, "Annotazioni");
    const chiave = chiaveRigaAnagrafica[idx];
    if (!chiave || !ann) return;
    dividiAnnotazioni(ann, primaData.get(chiave) ?? oggi).forEach((n, i) =>
      note.push({ codice: `a${idx}-${chiave}-${i}`.slice(0, 200), chiaveCliente: chiave, data: n.data ?? primaData.get(chiave) ?? oggi, testo: n.testo }),
    );
  });
  for (const [i, x] of notePerNuoveDaExport.entries()) {
    dividiAnnotazioni(x.testo, primaData.get(x.chiave) ?? oggi).forEach((n, j) =>
      note.push({ codice: `e${i}-${x.chiave}-${j}`.slice(0, 200), chiaveCliente: x.chiave, data: n.data ?? primaData.get(x.chiave) ?? oggi, testo: n.testo }),
    );
  }
  // numerazione del diario in ordine di data
  note.sort((a, b) => a.data.localeCompare(b.data));

  const clienteDi = (codicePratica: string | null, campoClienti: string | undefined) => {
    if (codicePratica && pratiche.has(codicePratica)) return pratiche.get(codicePratica)!.chiaveCliente;
    const nomi = nomiClienti(campoClienti);
    return nomi.length ? risolvi(nomi[0]) : null;
  };

  const impegni: ImpegnoTS[] = [];
  csv.impegni.forEach((r, i) => {
    const codicePratica = v(r, "Codice pratica");
    const chiaveCliente = clienteDi(codicePratica, r["Clienti"]);
    const tipoImpegno = (v(r, "Impegno") ?? "").toLowerCase();
    const titolo = v(r, "Oggetto") ?? v(r, "Impegno") ?? "Impegno";
    const data = dataTS(r["Data"]);
    impegni.push({
      codice: `i${i}-${codicePratica ?? ""}-${data ?? ""}`,
      chiaveCliente,
      codicePratica: codicePratica && pratiche.has(codicePratica) ? codicePratica : null,
      tipo: /udienza|appuntamento|incontro|colloquio/.test(tipoImpegno) && data ? "appuntamento" : "attivita",
      titolo: titolo.slice(0, 200),
      data,
      ora:
        v(r, "Ora")
          ?.match(/^\d{1,2}:\d{2}/)?.[0]
          ?.padStart(5, "0") ?? null,
      durata: Math.max(15, Math.min(480, numero(v(r, "Durata")) || 30)),
      fatto: /^evaso/i.test(v(r, "Stato") ?? ""),
      importante: !!v(r, "Importante") && !/^(no|0|false)$/i.test(v(r, "Importante")!),
      descrizione:
        [v(r, "Annotazioni"), v(r, "Intestatari") ? `Assegnato in TeamSystem a: ${v(r, "Intestatari")}` : null, v(r, "Impegno")].filter(Boolean).join("\n") ||
        null,
    });
  });

  const pagamenti: PagamentoTS[] = [];
  csv.movimenti.forEach((r, i) => {
    const importo = numero(v(r, "Importo pagamento(€)"));
    const data = dataTS(r["Data"]);
    if (importo <= 0 || !data || !/incasso/i.test(v(r, "Tipologia") ?? "incasso")) return;
    const codicePratica = v(r, "Codice pratica");
    const chiaveCliente = clienteDi(codicePratica, r["Clienti"]);
    if (!chiaveCliente) return;
    pagamenti.push({
      codice: `m${i}-${codicePratica ?? ""}-${data}-${importo}`,
      chiaveCliente,
      codicePratica: codicePratica && pratiche.has(codicePratica) ? codicePratica : null,
      data: data > oggi ? oggi : data,
      importo: Math.round(importo * 100) / 100,
      metodo: METODI[(v(r, "Modo pagamento") ?? "").toLowerCase()] ?? "altro",
      descrizione: `${v(r, "Descrizione") ?? "Incasso"} (da TeamSystem)`,
    });
  });

  const documenti = new Map<string, DocInfo>();
  for (const r of csv.documenti) {
    const codice = v(r, "Codice documento");
    if (!codice) continue;
    const codicePratica = v(r, "Codice pratica");
    documenti.set(codice, {
      codicePratica: codicePratica && pratiche.has(codicePratica) ? codicePratica : null,
      chiaveCliente: clienteDi(codicePratica, r["Clienti"]),
      titolo: v(r, "Titolo"),
      data: dataTS(r["Data"]),
    });
  }

  const tagSenzaCliente = assegnaTag(csv.tag ?? [], { clienti, omonimi, perCodiceTS, stessaPersona, avvisi });

  return {
    clienti: [...clienti.values()],
    pratiche: [...pratiche.values()],
    note,
    impegni,
    pagamenti,
    documenti,
    avvisi,
    dubbi: [...dubbi.values()],
    tagSenzaCliente,
  };
}

export type ModelloTS = ReturnType<typeof costruisciModello>;

/**
 * File dei tag (codice anagrafica, nome, codice fiscale, tag): etichette e telefoni ai clienti del backup.
 * Abbinamento: codice anagrafica (se c'è il file ExportAnagrafiche), poi codice fiscale, poi nome
 * (con omonimi decide il codice fiscale; se non basta, i tag non vengono assegnati e compaiono nell'elenco).
 * Il codice anagrafica viene annotato nelle note del cliente: serve per i prossimi aggiornamenti dei tag.
 */
function assegnaTag(
  righe: RigaTag[],
  x: {
    clienti: Map<string, ClienteTS>;
    omonimi: Map<string, string[]>;
    perCodiceTS: Map<string, string>;
    stessaPersona: (c: ClienteTS, cf: string | null, nascita: string | null) => boolean;
    avvisi: string[];
  },
) {
  if (!righe.length) return [];
  const perCf = new Map<string, ClienteTS[]>();
  for (const c of x.clienti.values()) if (c.codice_fiscale) perCf.set(c.codice_fiscale, [...(perCf.get(c.codice_fiscale) ?? []), c]);
  const senza: { codice: string; nominativo: string; motivo: string; tags: string[] }[] = [];
  const conteggio = { codice: 0, cf: 0, nome: 0 };
  for (const t of righe) {
    let c: ClienteTS | undefined = x.clienti.get(x.perCodiceTS.get(t.codice) ?? "");
    if (c) conteggio.codice++;
    if (!c && t.cf && perCf.get(t.cf)?.length === 1) {
      c = perCf.get(t.cf)![0];
      conteggio.cf++;
    }
    if (!c) {
      const basi = [...new Set([t.nominativo, `${t.cognome} ${t.nome}`].map(chiaveNome).filter(Boolean))];
      const candidati = [...new Set(basi.flatMap((b) => x.omonimi.get(b) ?? []))].map((k) => x.clienti.get(k)!);
      const compatibili = candidati.filter((k) => x.stessaPersona(k, t.cf, null));
      if (compatibili.length === 1) {
        c = compatibili[0];
        conteggio.nome++;
      } else {
        if (t.tags.length || t.telefoni.length)
          senza.push({
            codice: t.codice,
            nominativo: t.nominativo,
            motivo: compatibili.length > 1 ? "più clienti con questo nome" : "cliente non presente nel backup",
            tags: t.tags,
          });
        continue;
      }
    }
    const presenti = new Set((c.tags ?? []).map((e) => e.toLowerCase()));
    c.tags = [...(c.tags ?? []), ...t.tags.filter((e) => !presenti.has(e.toLowerCase()))];
    const telefoni = t.telefoni.filter((n) => n !== c!.telefono);
    if (!c.telefono && telefoni.length) c.telefono = telefoni.shift()!;
    const note = [c.note_generali];
    if (!c.note_generali?.includes("Codice anagrafica TeamSystem")) note.push(`Codice anagrafica TeamSystem: ${t.codice}`);
    const nuovi = telefoni.filter((n) => !c!.note_generali?.includes(n));
    if (nuovi.length) note.push(`Altri telefoni (da TeamSystem): ${nuovi.map((n) => "+" + n).join(", ")}`);
    c.note_generali = note.filter(Boolean).join("\n") || null;
  }
  x.avvisi.unshift(
    `File dei tag: ${conteggio.codice + conteggio.cf + conteggio.nome} anagrafiche abbinate (${conteggio.codice} per codice, ${conteggio.cf} per codice fiscale, ${conteggio.nome} per nome)` +
      (senza.length ? `, ${senza.length} con tag non assegnati (elenco qui sotto)` : ""),
  );
  return senza;
}

/** Abbina un file dello ZIP al cliente e alla pratica: prima da Documenti.csv, poi dal numero della cartella. */
export function abbinaDocumento(
  modello: { documenti: Map<string, DocInfo>; pratiche: PraticaTS[] },
  percorso: string,
  praticaPerCodice: Map<string, PraticaTS>,
) {
  const p = leggiPercorsoDocumento(percorso);
  if (!p) return null;
  const info = modello.documenti.get(p.codice);
  const codicePratica = info?.codicePratica ?? (praticaPerCodice.has(p.cartella) ? p.cartella : null);
  const chiaveCliente = info?.chiaveCliente ?? (codicePratica ? (praticaPerCodice.get(codicePratica)?.chiaveCliente ?? null) : null);
  return { ...p, codicePratica, chiaveCliente, titolo: info?.titolo ?? null, data: info?.data ?? null };
}

// ---------------------------------------------------------------------
// Smistamento dei documenti nelle cartelle del cliente (dal nome del file)
// ---------------------------------------------------------------------
export const CARTELLE_STANDARD = [
  "Documenti di identità",
  "Permesso di soggiorno",
  "Lavoro e reddito",
  "Famiglia",
  "Pratiche e istanze",
  "Ricevute e pagamenti",
] as const;
export type CartellaStandard = (typeof CARTELLE_STANDARD)[number];

const REGOLE: [RegExp, CartellaStandard][] = [
  [
    /passaport|passport|carta.?(d.?)?identit|\bc\.?i\.?\b|\bcie\b|patente|codice.?fiscale|tessera.?sanitaria|document[oi].?(d.?)?identit/i,
    "Documenti di identità",
  ],
  [
    /permesso|\bpds\b|\bp\.?s\.?\b|carta.?di.?soggiorno|titolo.?di.?soggiorno|\bkit\b|cedolino|impronte|fotosegnalament|ricevuta.?poste|questura/i,
    "Permesso di soggiorno",
  ],
  [
    /busta|buste|\bcud\b|\bcu\b|\b730\b|unilav|contratto.?(di.?)?lavoro|assunzion|lettera.?(di.?)?licenziament|\bf24\b|inps|reddit|estratto.?conto|\bisee\b|\bdurc\b|visura/i,
    "Lavoro e reddito",
  ],
  [
    /nascita|matrimonio|stato.?(di.?)?famiglia|\bmorte\b|decesso|divorzio|figli|coniuge|parentela|cittadinanza|avo.?italiano|discendenza|naturalizzazion/i,
    "Famiglia",
  ],
  [/fattur|bonifico|pagament|parcella|quietanza|bollettin|\bricevuta.?(di.?)?pagamento|marca.?da.?bollo|contribut/i, "Ricevute e pagamenti"],
  [
    /\bpec\b|accettazione|consegna|ricevuta|decreto|sentenza|ricorso|citazione|ordinanza|memoria|procura|mandato|istanza|diffida|nulla.?osta|idoneit|alloggi|ospitalit|ospitante|domanda|richiesta|convocazion|prefettura|sportello.?unico|tribunale|udienza/i,
    "Pratiche e istanze",
  ],
];

/** Cartella suggerita dal nome del file e dal titolo, oppure null se non è chiaro (lo decide l'AI o va in «TeamSystem»). */
export function cartellaDaNome(nome: string, titolo?: string | null): CartellaStandard | null {
  const testo = `${titolo ?? ""} ${nome}`.replace(/[_.-]+/g, " ");
  for (const [re, cartella] of REGOLE) if (re.test(testo)) return cartella;
  return null;
}

/** Documenti da cui l'AI può leggere i dati anagrafici (passaporti, permessi, carte d'identità). */
export function documentoDiIdentita(nome: string, titolo?: string | null) {
  const testo = `${titolo ?? ""} ${nome}`.replace(/[_.-]+/g, " ");
  return (
    /passaport|passport|permesso|\bpds\b|carta.?di.?soggiorno|titolo.?di.?soggiorno|carta.?(d.?)?identit|\bcie\b/i.test(testo) &&
    /\.(pdf|jpe?g|png|webp)_?$/i.test(nome)
  );
}
