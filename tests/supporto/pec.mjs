/**
 * Generatori di messaggi PEC finti nel formato dei gestori (busta di trasporto, ricevute),
 * usati dalle prove automatiche e dalla casella finta di servizi-finti.mjs.
 * Nessun dato reale: nomi e indirizzi sono inventati.
 */
import MailComposer from "nodemailer/lib/mail-composer/index.js";

const compila = (opzioni) => new MailComposer(opzioni).compile().build();
let progressivo = 0;
export const nuovoId = (dominio = "pec.test") => `${Date.now()}.${++progressivo}.${Math.random().toString(36).slice(2)}@${dominio}`;

const daticert = (tipo, { mittente, destinatario, oggetto, msgid }) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<postacert tipo="${tipo}" errore="nessuno">
  <intestazione><mittente>${mittente}</mittente><destinatari tipo="certificato">${destinatario}</destinatari><oggetto>${oggetto}</oggetto></intestazione>
  <dati><gestore-emittente>GESTORE DI PROVA</gestore-emittente><identificativo>${nuovoId()}</identificativo><msgid>&lt;${msgid}&gt;</msgid></dati>
</postacert>`;

/**
 * PEC ricevuta: busta del gestore con il messaggio originale in postacert.eml.
 * @param {{ da: string, a: string, oggetto: string, testo: string, allegati?: { filename: string, content: Buffer | string, contentType?: string }[], messageId?: string }} p
 */
export async function costruisciPec({ da, a, oggetto, testo, allegati = [], messageId = nuovoId("pec.interno.it") }) {
  const interno = await compila({ from: da, to: a, subject: oggetto, text: testo, messageId: `<${messageId}>`, attachments: allegati });
  return compila({
    from: `"Per conto di: ${da}" <posta-certificata@pec.test>`,
    replyTo: da,
    to: a,
    subject: `POSTA CERTIFICATA: ${oggetto}`,
    messageId: `<busta-${messageId}>`,
    headers: { "X-Trasporto": "posta-certificata" },
    text: `Messaggio di posta certificata\nIl giorno ... il messaggio "${oggetto}" è stato inviato da "${da}"`,
    attachments: [
      { filename: "daticert.xml", content: daticert("posta-certificata", { mittente: da, destinatario: a, oggetto, msgid: messageId }), contentType: "application/xml" },
      { filename: "postacert.eml", content: interno, contentType: "message/rfc822" },
    ],
  });
}

/**
 * Ricevuta del gestore (accettazione, avvenuta-consegna, errore-consegna, ...) riferita a un messaggio inviato.
 * @param {{ tipo: string, riferimento: string, da: string, a: string, oggetto: string }} p
 */
export async function costruisciRicevuta({ tipo, riferimento, da, a, oggetto }) {
  const prefisso = { accettazione: "ACCETTAZIONE", "avvenuta-consegna": "CONSEGNA", "errore-consegna": "AVVISO DI MANCATA CONSEGNA", "non-accettazione": "AVVISO DI NON ACCETTAZIONE" }[tipo] ?? tipo.toUpperCase();
  return compila({
    from: `"Posta Certificata" <posta-certificata@pec.test>`,
    to: da,
    subject: `${prefisso}: ${oggetto}`,
    messageId: `<${nuovoId()}>`,
    headers: { "X-Ricevuta": tipo, "X-Riferimento-Message-ID": `<${riferimento}>` },
    text: `Ricevuta di ${tipo}\nIl messaggio "${oggetto}" proveniente da "${da}" ed indirizzato a "${a}" ...`,
    attachments: [{ filename: "daticert.xml", content: daticert(tipo, { mittente: da, destinatario: a, oggetto, msgid: riferimento }), contentType: "application/xml" }],
  });
}

/**
 * Copia di un messaggio inviato, come compare nella cartella «Posta inviata».
 * @param {{ da: string, a: string, oggetto: string, testo: string, allegati?: { filename: string, content: Buffer | string, contentType?: string }[], messageId?: string }} p
 */
export async function costruisciInviata({ da, a, oggetto, testo, allegati = [], messageId = nuovoId("pec.test") }) {
  return compila({ from: da, to: a, subject: oggetto, text: testo, messageId: `<${messageId}>`, attachments: allegati });
}
