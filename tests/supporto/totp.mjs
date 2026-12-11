/**
 * Codice a 6 cifre come quello delle app di autenticazione (RFC 6238), per le prove del doppio controllo.
 */
import crypto from "node:crypto";

/** @param {string} b32 */
function base32(b32) {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bit = "";
  for (const c of b32.replace(/=+$/, "").toUpperCase()) bit += alfabeto.indexOf(c).toString(2).padStart(5, "0");
  const out = [];
  for (let i = 0; i + 8 <= bit.length; i += 8) out.push(parseInt(bit.slice(i, i + 8), 2));
  return Buffer.from(out);
}

/**
 * @param {string} segreto chiave in base32 mostrata all'attivazione
 * @param {number} [adesso] millisecondi
 */
export function codiceTotp(segreto, adesso = Date.now()) {
  const contatore = Buffer.alloc(8);
  contatore.writeBigUInt64BE(BigInt(Math.floor(adesso / 30000)));
  const h = crypto.createHmac("sha1", base32(segreto)).update(contatore).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Attende la finestra di 30 secondi successiva (un codice appena usato non va riusato). */
export async function prossimoCodice(segreto, /** @type {string | null} */ ultimo = null) {
  let c = codiceTotp(segreto);
  while (c === ultimo) {
    await new Promise((r) => setTimeout(r, 1000));
    c = codiceTotp(segreto);
  }
  return c;
}
