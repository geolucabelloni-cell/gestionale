import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

/**
 * Stampa in PDF di una PEC (inviata o ricevuta) o di una sua ricevuta, come le salva lo studio:
 * intestazione Da / A / Data / Oggetto / Allegati e sotto il testo. Il file .eml originale (con la firma del gestore)
 * resta comunque conservato nella sezione PEC.
 */
let font: Promise<[Buffer, Buffer]> | null = null;
const caricaFont = () =>
  (font ??= Promise.all([
    fs.readFile(path.join(process.cwd(), "assets/fonts/LiberationSans-Regular.ttf")),
    fs.readFile(path.join(process.cwd(), "assets/fonts/LiberationSans-Bold.ttf")),
  ]));

const A4 = { w: 595.28, h: 841.89 };
const M = 50;
const GRIGIO = rgb(0.4, 0.43, 0.48);
const NERO = rgb(0.1, 0.1, 0.12);

export type DatiStampaPec = {
  titolo: string; // «Posta certificata inviata», «Ricevuta di avvenuta consegna»…
  mittente: string | null;
  destinatari: string[];
  data: string; // ISO
  oggetto: string | null;
  allegati: string[];
  testo: string;
};

export async function pdfPec(m: DatiStampaPec): Promise<Buffer> {
  const [regular, bold] = await caricaFont();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(m.oggetto ?? m.titolo);
  doc.setCreator("IOSTRANIERO gestionale");
  const fR = await doc.embedFont(regular, { subset: true });
  const fB = await doc.embedFont(bold, { subset: true });
  const ok = new Set(fR.getCharacterSet());
  const pulisci = (s: string) => [...s.replace(/\t/g, "    ")].map((c) => (ok.has(c.codePointAt(0)!) ? c : "?")).join("");

  let pagina!: PDFPage;
  let y = 0;
  const nuova = () => {
    pagina = doc.addPage([A4.w, A4.h]);
    y = A4.h - M;
  };
  const larghezza = A4.w - 2 * M;
  /** Spezza una riga lunga in più righe che stanno nella pagina. */
  const aCapo = (riga: string, f: PDFFont, size: number, max = larghezza) => {
    const out: string[] = [];
    let corrente = "";
    for (const parola of pulisci(riga).split(/(\s+)/)) {
      const prova = corrente + parola;
      if (f.widthOfTextAtSize(prova, size) <= max || !corrente.trim()) {
        // parola più lunga della riga (es. un indirizzo): si taglia
        if (f.widthOfTextAtSize(prova, size) > max && !corrente.trim()) {
          let pezzo = "";
          for (const c of prova) {
            if (f.widthOfTextAtSize(pezzo + c, size) > max) {
              out.push(pezzo);
              pezzo = "";
            }
            pezzo += c;
          }
          corrente = pezzo;
        } else corrente = prova;
      } else {
        out.push(corrente.trimEnd());
        corrente = parola.trimStart();
      }
    }
    out.push(corrente.trimEnd());
    return out;
  };
  const scrivi = (riga: string, f: PDFFont, size: number, colore = NERO, x = M, max = larghezza) => {
    for (const r of aCapo(riga, f, size, max)) {
      if (y - size * 1.4 < M) nuova();
      y -= size * 1.4;
      pagina.drawText(r, { x, y, size, font: f, color: colore });
    }
  };

  nuova();
  scrivi(m.titolo, fB, 14);
  y -= 6;
  const data = new Date(m.data).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "full", timeStyle: "short" });
  const righe: [string, string][] = [
    ["Da", m.mittente ?? ""],
    ["A", m.destinatari.join(", ")],
    ["Data", data],
    ["Oggetto", m.oggetto ?? ""],
  ];
  if (m.allegati.length) righe.push(["Allegati", m.allegati.join("; ")]);
  for (const [etichetta, valore] of righe) {
    const yPrima = y;
    scrivi(valore || "-", etichetta === "Oggetto" ? fB : fR, 10, NERO, M + 70, larghezza - 70);
    pagina.drawText(`${etichetta}:`, { x: M, y: yPrima - 14, size: 10, font: fB, color: GRIGIO });
  }
  y -= 8;
  pagina.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.7, color: GRIGIO });
  y -= 8;
  for (const riga of (m.testo || "").replace(/\r/g, "").split("\n")) {
    if (!riga.trim()) {
      y -= 6;
      continue;
    }
    scrivi(riga, fR, 10.5);
  }
  return Buffer.from(await doc.save());
}

/** «RICHIESTA_APPUNTAMENTO_URGENTE_…_Sig.ra_HACHCHADI.pdf», con il prefisso delle ricevute: lo schema dello studio. */
export function nomePdfPec(oggetto: string | null, prefisso = "") {
  const base =
    (oggetto ?? "")
      .replace(
        /^\s*(posta certificata|accettazione|non accettazione|avvenuta consegna|consegna|presa in carico|errore di consegna|mancata consegna|preavviso di mancata consegna|anomalia messaggio|rilevazione virus)\s*:\s*/i,
        "",
      )
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9.]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 100) || "PEC";
  return `${prefisso ? prefisso + "_" : ""}${base}.pdf`;
}
