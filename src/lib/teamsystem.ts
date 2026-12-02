/**
 * Lettura del backup di TeamSystem (cartella "dati" con i CSV + cartella "documenti/<pratica>/<codice>_<nome>").
 * Solo logica pura: usata nel browser durante l'importazione e nei test.
 */
import { dataIso } from "@/lib/importazione";
import { normalizzaTelefono } from "@/lib/telefono";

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
const lettere = (s: string) => senzaAccenti(s).toUpperCase().replace(/[^A-Z]/g, "");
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
export function separaNome(nominativo: string, codiceFiscale: string | null | undefined, ordine: OrdineNomi): { cognome: string; nome: string; daCodiceFiscale: boolean } {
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
  indirizzo: string | null;
  citta: string | null;
  cap: string | null;
  telefono: string | null;
  email: string | null;
  note_generali: string | null;
  soloDaPratiche: boolean;
};
export type PraticaTS = { codice: string; chiaveCliente: string; tipo: string; stato: string; data_apertura: string | null; riferimento: string | null; descrizione: string | null; compenso: number | null };
export type NotaTS = { codice: string; chiaveCliente: string; data: string; testo: string };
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
export type PagamentoTS = { codice: string; chiaveCliente: string; codicePratica: string | null; data: string; importo: number; metodo: string; descrizione: string };
export type DocInfo = { codicePratica: string | null; chiaveCliente: string | null; titolo: string | null; data: string | null };

const v = (r: Riga, k: string) => {
  const s = r[k]?.trim();
  return s ? s : null;
};
const numero = (s: string | null) => {
  if (!s) return 0;
  const n = Number(s.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const STATI: Record<string, string> = { aperta: "aperta", chiusa: "archiviata", archiviata: "archiviata", sospesa: "in_lavorazione", "in corso": "in_lavorazione" };
const METODI: Record<string, string> = { contanti: "contanti", bonifico: "bonifico", assegno: "assegno", pos: "pos", bancomat: "pos", carta: "pos", "carta di credito": "pos" };

export function costruisciModello(csv: { anagrafiche: Riga[]; pratiche: Riga[]; documenti: Riga[]; impegni: Riga[]; movimenti: Riga[] }, ordine: OrdineNomi, oggi: string) {
  const clienti = new Map<string, ClienteTS>();
  const avvisi: string[] = [];

  for (const r of csv.anagrafiche) {
    const nominativo = v(r, "Nome");
    if (!nominativo) {
      if (v(r, "Annotazioni")) avvisi.push(`Anagrafica senza nome con annotazioni: «${v(r, "Annotazioni")!.slice(0, 80)}…»`);
      continue;
    }
    const chiave = chiaveNome(nominativo);
    if (!chiave) continue;
    if (clienti.has(chiave)) {
      avvisi.push(`Anagrafica ripetuta: ${nominativo} (unita alla prima)`);
      continue;
    }
    const cf = v(r, "Codice fiscale")?.toUpperCase() ?? null;
    const diviso = separaNome(nominativo, cf, ordine);
    clienti.set(chiave, {
      chiave,
      nominativo,
      ...diviso,
      data_nascita: dataTS(r["Data di nascita"]),
      luogo_nascita: v(r, "Luogo di nascita"),
      codice_fiscale: cf && /^[A-Z0-9]{16}$/.test(cf) ? cf : null,
      indirizzo: v(r, "Indirizzo"),
      citta: v(r, "Città"),
      cap: v(r, "CAP"),
      telefono: normalizzaTelefono(v(r, "Cellulare(1)") ?? v(r, "Cellulare(2)") ?? v(r, "Telefono casa") ?? v(r, "Telefono ufficio")),
      email: v(r, "Email")?.toLowerCase() ?? null,
      note_generali: null,
      soloDaPratiche: false,
    });
  }

  const nuovoDaNome = (nominativo: string) => {
    const chiave = chiaveNome(nominativo);
    if (!clienti.has(chiave)) {
      clienti.set(chiave, {
        chiave,
        nominativo,
        ...separaNome(nominativo, null, ordine),
        data_nascita: null,
        luogo_nascita: null,
        codice_fiscale: null,
        indirizzo: null,
        citta: null,
        cap: null,
        telefono: null,
        email: null,
        note_generali: null,
        soloDaPratiche: true,
      });
    }
    return chiave;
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
    const chiaveCliente = nuovoDaNome(nomi[0]); // il primo cliente è l'intestatario
    const data = dataTS(r["Data apertura"]);
    if (data && (!primaData.has(chiaveCliente) || data < primaData.get(chiaveCliente)!)) primaData.set(chiaveCliente, data);
    const tipo = v(r, "Oggetto") ?? v(r, "Tipologia") ?? "Pratica";
    const rif = [v(r, "Codice archivio") ? `archivio ${v(r, "Codice archivio")}` : null, v(r, "R.G.") && v(r, "R.G.") !== "0/0" ? `R.G. ${v(r, "R.G.")}` : null]
      .filter(Boolean)
      .join(" – ");
    const compenso = numero(v(r, "Valore(€)"));
    pratiche.set(codice, {
      codice,
      chiaveCliente,
      tipo: tipo.slice(0, 200),
      stato: STATI[(v(r, "Stato") ?? "").toLowerCase()] ?? "aperta",
      data_apertura: data,
      riferimento: rif || null,
      descrizione: [v(r, "Tipologia"), v(r, "Autorità"), v(r, "Avvocato") ? `Avvocato: ${v(r, "Avvocato")}` : null, nomi.length > 1 ? `Altri clienti: ${nomi.slice(1).join(", ")}` : null]
        .filter(Boolean)
        .join(" · ") || null,
      compenso: compenso > 0 ? compenso : null,
    });
    dividiAnnotazioni(r["Annotazioni"], data ?? oggi).forEach((n, i) =>
      note.push({ codice: `p${codice}-${i}`, chiaveCliente, data: n.data ?? data ?? oggi, testo: `[${tipo}] ${n.testo}` }),
    );
  }
  for (const r of csv.anagrafiche) {
    const nominativo = v(r, "Nome");
    const ann = v(r, "Annotazioni");
    if (!nominativo || !ann) continue;
    const chiave = chiaveNome(nominativo);
    dividiAnnotazioni(ann, primaData.get(chiave) ?? oggi).forEach((n, i) =>
      note.push({ codice: `a${chiave}-${i}`.slice(0, 200), chiaveCliente: chiave, data: n.data ?? primaData.get(chiave) ?? oggi, testo: n.testo }),
    );
  }
  // numerazione del diario in ordine di data
  note.sort((a, b) => a.data.localeCompare(b.data));

  const clienteDi = (codicePratica: string | null, campoClienti: string | undefined) => {
    if (codicePratica && pratiche.has(codicePratica)) return pratiche.get(codicePratica)!.chiaveCliente;
    const nomi = nomiClienti(campoClienti);
    return nomi.length ? nuovoDaNome(nomi[0]) : null;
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
      ora: v(r, "Ora")?.match(/^\d{1,2}:\d{2}/)?.[0]?.padStart(5, "0") ?? null,
      durata: Math.max(15, Math.min(480, numero(v(r, "Durata")) || 30)),
      fatto: /^evaso/i.test(v(r, "Stato") ?? ""),
      importante: !!v(r, "Importante") && !/^(no|0|false)$/i.test(v(r, "Importante")!),
      descrizione: [v(r, "Annotazioni"), v(r, "Intestatari") ? `Assegnato in TeamSystem a: ${v(r, "Intestatari")}` : null, v(r, "Impegno")].filter(Boolean).join("\n") || null,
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

  return { clienti: [...clienti.values()], pratiche: [...pratiche.values()], note, impegni, pagamenti, documenti, avvisi };
}

export type ModelloTS = ReturnType<typeof costruisciModello>;

/** Abbina un file dello ZIP al cliente e alla pratica: prima da Documenti.csv, poi dal numero della cartella. */
export function abbinaDocumento(modello: { documenti: Map<string, DocInfo>; pratiche: PraticaTS[] }, percorso: string, praticaPerCodice: Map<string, PraticaTS>) {
  const p = leggiPercorsoDocumento(percorso);
  if (!p) return null;
  const info = modello.documenti.get(p.codice);
  const codicePratica = info?.codicePratica ?? (praticaPerCodice.has(p.cartella) ? p.cartella : null);
  const chiaveCliente = info?.chiaveCliente ?? (codicePratica ? (praticaPerCodice.get(codicePratica)?.chiaveCliente ?? null) : null);
  return { ...p, codicePratica, chiaveCliente, titolo: info?.titolo ?? null, data: info?.data ?? null };
}
