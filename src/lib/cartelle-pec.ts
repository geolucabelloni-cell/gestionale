/**
 * Cartelle delle PEC nei documenti del cliente, come in TeamSystem: «PEC / 10OTT25».
 * Logica pura: usata dal server (PEC del gestionale) e dall'importazione del backup (nel browser).
 */
import { isRicevutaPec } from "@/lib/teamsystem";

export const CARTELLA_PEC = "PEC";
const MESI = ["GEN", "FEB", "MAR", "APR", "MAG", "GIU", "LUG", "AGO", "SET", "OTT", "NOV", "DIC"];

/** "2026-12-10" o un istante ISO → «10DIC26» (giorno in ora italiana). */
export function nomeCartellaData(data: string | Date): string {
  const d = typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : new Date(data).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const [a, m, g] = d.split("-");
  return `${g}${MESI[Number(m) - 1]}${a.slice(2)}`;
}

/** «10DIC26» → "2026-12-10" (null se il nome non è una data in quel formato): serve per ordinare le cartelle. */
export function dataDaNomeCartella(nome: string): string | null {
  const m = nome
    .trim()
    .toUpperCase()
    .match(/^(\d{1,2})\s?([A-Z]{3})\s?(\d{2}|\d{4})$/);
  const mese = m ? MESI.indexOf(m[2]) : -1;
  if (!m || mese < 0) return null;
  const anno = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${anno}-${String(mese + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** Documento di TeamSystem che è una PEC o una sua ricevuta (va nella cartella PEC con la data). */
export function isDocumentoPec(nome: string, titolo?: string | null) {
  const t = `${nome} ${titolo ?? ""}`;
  return isRicevutaPec(nome) || /\.eml$/i.test(nome) || /(^|[^a-z])pec([^a-z]|$)|postacert|daticert|posta[\s_.-]?certificata/i.test(t);
}

/** Nome di file leggibile per una PEC o una ricevuta: «Consegna - OGGETTO.eml». */
export function nomeFilePec(prefisso: string, oggetto: string | null) {
  const pulito = (oggetto ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return `${prefisso}${pulito ? " - " + pulito : ""}.eml`;
}
