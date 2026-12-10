/**
 * Etichette (tag) esportate da TeamSystem: file CSV con
 * «Codice anagrafica;Denominazione;Cognome;Nome;Codice fiscale;Tag» (tag separati da virgola).
 * Solo logica pura: usata nell'importazione del backup (nel browser) e nelle prove.
 *
 * Nei tag di TeamSystem ci sono:
 *  - i codici dello studio (2770SS, 498RIP, 1203VES…) → etichette, scritte come le cerca la PEC («2770ss»);
 *  - numeri di telefono → non diventano etichette: completano il telefono del cliente o finiscono nelle note;
 *  - tutto il resto (DRIVE, SANATORIA, SOLL.SAN…) → etichette così come sono.
 */
import Papa from "papaparse";
import { normalizzaTelefono } from "@/lib/telefono";

export type RigaTag = { codice: string; nominativo: string; cognome: string; nome: string; cf: string | null; tags: string[]; telefoni: string[] };

const CODICE_STUDIO = /^(\d{2,5})\s*(ss|rip|ripd|ves|bg|tr|co|gest|rin|arip|brip)$/i;
const TELEFONO = /^\+?\d{9,13}$/;

/** Un tag di TeamSystem: «telefono» oppure l'etichetta normalizzata. */
export function classificaTag(grezzo: string): { telefono: string } | { tag: string } | null {
  const s = grezzo
    .trim()
    .replace(/^="?|"$/g, "")
    .trim();
  if (!s) return null;
  if (TELEFONO.test(s.replace(/[\s.\-/]/g, ""))) {
    const t = normalizzaTelefono(s);
    return t ? { telefono: t } : null;
  }
  const m = s.match(CODICE_STUDIO);
  if (m) return { tag: `${m[1]}${m[2].toLowerCase()}` };
  return { tag: s.replace(/\s+/g, " ") };
}

export function leggiFileTag(testo: string): { righe: RigaTag[]; errore?: string } {
  const r = Papa.parse<Record<string, string>>(testo.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: true,
    delimiter: "",
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  const campi = r.meta.fields ?? [];
  if (!campi.includes("tag") || !campi.includes("codice anagrafica"))
    return { righe: [], errore: "Il file deve avere le colonne «Codice anagrafica» e «Tag» (esportazione dei tag da TeamSystem)" };
  const righe: RigaTag[] = [];
  for (const x of r.data) {
    const codice = (x["codice anagrafica"] ?? "").trim();
    if (!codice) continue;
    const cognome = (x["cognome"] ?? "").trim();
    const nome = (x["nome"] ?? "").trim();
    const tags = new Set<string>();
    const telefoni = new Set<string>();
    // i tag sono separati da virgola; con ; come separatore di colonna il campo può contenere anche le virgolette di Excel (="...")
    for (const pezzo of (x["tag"] ?? "").split(",")) {
      const c = classificaTag(pezzo);
      if (!c) continue;
      if ("telefono" in c) telefoni.add(c.telefono);
      else tags.add(c.tag);
    }
    const cf = (x["codice fiscale"] ?? "").trim().toUpperCase();
    righe.push({
      codice,
      nominativo: (x["denominazione"] ?? "").trim() || [cognome, nome].filter(Boolean).join(" "),
      cognome,
      nome,
      cf: /^[A-Z0-9]{16}$/.test(cf) ? cf : null,
      tags: [...tags],
      telefoni: [...telefoni],
    });
  }
  return { righe };
}
