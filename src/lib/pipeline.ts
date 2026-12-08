import type { Database } from "@/lib/database.types";

export type Fase = Database["public"]["Enums"]["fase_pipeline"];

/**
 * Le colonne della pipeline e le regole per passare dall'una all'altra
 * (il «mini-manuale» da aprire ogni mattina con il team).
 * `limiteGiorni`: oltre questo tempo nella colonna la scheda diventa rossa.
 */
export const FASI: { id: Fase; nome: string; regola: string; colore: string; limiteGiorni?: number; chiusa?: boolean }[] = [
  { id: "nuovo", nome: "Nuovo contatto", regola: "Rispondere entro 24 ore: fissare la consulenza o mettere una data per richiamare.", colore: "border-t-sky-400", limiteGiorni: 1 },
  { id: "da_richiamare", nome: "Da richiamare", regola: "Sempre con una data. A breve = entro 10 giorni. Diventa rossa il giorno dopo la data.", colore: "border-t-amber-400" },
  { id: "consulenza_fissata", nome: "Consulenza fissata", regola: "Ci arriva da sola quando fissi l'appuntamento in agenda.", colore: "border-t-violet-400" },
  { id: "consulenza_fatta", nome: "Consulenza fatta", regola: "Il cliente decide: entro 10 giorni aprire la pratica o richiamarlo.", colore: "border-t-orange-400", limiteGiorni: 10 },
  { id: "pratica_aperta", nome: "Pratica aperta", regola: "Ci arriva da sola quando apri una pratica per il cliente.", colore: "border-t-green-500", chiusa: true },
  { id: "perso", nome: "Perso", regola: "Sempre con il motivo: serve a capire cosa migliorare.", colore: "border-t-slate-400", chiusa: true },
];
export const NOME_FASE = Object.fromEntries(FASI.map((f) => [f.id, f.nome])) as Record<Fase, string>;
export const FASI_APERTE = FASI.filter((f) => !f.chiusa).map((f) => f.id);

export const CANALI = ["Passaparola", "Cliente già seguito", "WhatsApp", "Telefono", "Passaggio in sede", "Facebook / Instagram", "Google", "Sito web", "Associazione / ente", "Altro"];

export const MOTIVI_PERSO = ["Non risponde più", "Prezzo", "Ha scelto un altro studio", "Non ha i requisiti", "Ha rimandato", "Altro"];

/** Stato della scheda rispetto alle regole: «in ritardo» = da gestire subito. */
export function semaforo(o: { fase: Fase; prossimo_contatto: string | null; giorniNellaFase: number }, oggi: string): "rosso" | "giallo" | null {
  if (o.fase === "da_richiamare") {
    if (!o.prossimo_contatto || o.prossimo_contatto < oggi) return "rosso";
    if (o.prossimo_contatto === oggi) return "giallo";
    return null;
  }
  const limite = FASI.find((f) => f.id === o.fase)?.limiteGiorni;
  if (limite !== undefined && o.giorniNellaFase >= limite) return "rosso";
  return null;
}
