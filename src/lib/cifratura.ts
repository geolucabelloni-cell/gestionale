import "server-only";
import crypto from "node:crypto";

/**
 * Cifratura dei segreti salvati nel database (es. password della casella PEC).
 * AES-256-GCM; la chiave è CHIAVE_CIFRATURA (32 byte in base64) se impostata,
 * altrimenti è ricavata dalla chiave di servizio di Supabase, che esiste solo sul server.
 * Così una copia del database da sola non basta a leggere le password.
 */
function chiave(): Buffer {
  const esplicita = process.env.CHIAVE_CIFRATURA;
  if (esplicita) {
    const k = Buffer.from(esplicita, "base64");
    if (k.length !== 32) throw new Error("CHIAVE_CIFRATURA deve essere di 32 byte in base64");
    return k;
  }
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("Manca la chiave per cifrare i segreti");
  return Buffer.from(crypto.hkdfSync("sha256", base, "iostraniero", "segreti-gestionale-v1", 32));
}

export function cifra(testo: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chiave(), iv);
  const dati = Buffer.concat([c.update(testo, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), dati.toString("base64")].join(".");
}

export function decifra(cifrato: string): string {
  const [versione, iv, tag, dati] = cifrato.split(".");
  if (versione !== "v1" || !iv || !tag || !dati) throw new Error("Segreto non leggibile");
  const d = crypto.createDecipheriv("aes-256-gcm", chiave(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(dati, "base64")), d.final()]).toString("utf8");
}
