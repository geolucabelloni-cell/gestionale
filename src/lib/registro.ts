/** Descrizioni leggibili delle voci del registro attività. */
export const AZIONI: Record<string, string> = {
  apre_scheda_cliente: "Ha aperto la scheda del cliente",
  apre_documento: "Ha aperto un documento",
  scarica_pec: "Ha scaricato una PEC originale",
  crea_cliente: "Ha creato un cliente",
  modifica_cliente: "Ha modificato l'anagrafica",
  elimina_nota: "Ha eliminato una nota del diario",
  sposta_nota: "Ha spostato una nota",
  cestina_cliente: "Ha messo un cliente nel cestino",
  ripristina_cliente: "Ha ripristinato un cliente",
  cestina_pratica: "Ha messo una pratica nel cestino",
  ripristina_pratica: "Ha ripristinato una pratica",
  cestina_documento: "Ha messo un documento nel cestino",
  ripristina_documento: "Ha ripristinato un documento",
  annullamento: "Ha annullato un incasso",
  annullato: "Ha annullato un incasso",
  backup_dati: "Ha scaricato il backup dei dati",
  svuota_sede: "Ha svuotato i dati della sede",
  configura_pec: "Ha configurato la casella PEC",
  sposta_casella_pec: "Ha spostato la casella PEC",
  azzera_doppio_controllo: "Ha azzerato il doppio controllo di un utente",
  mfa_obbligatoria_accesa: "Ha reso obbligatorio il doppio controllo",
  mfa_obbligatoria_spenta: "Ha reso facoltativo il doppio controllo",
  importazione_accesa: "Ha attivato l'importazione da TeamSystem",
  importazione_spenta: "Ha disattivato l'importazione da TeamSystem",
  importa_tag_teamsystem: "Ha importato i tag da TeamSystem",
};

/** «Chrome su Windows», «Safari su iPhone»… dal nome del browser. */
export function dispositivo(ua: string | null) {
  if (!ua) return "—";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const sistema = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : "";
  return sistema ? `${browser} su ${sistema}` : browser;
}
