import { test } from "node:test";
import assert from "node:assert/strict";
import { soloConferma } from "@/lib/whatsapp-conferme";

test("conferme e ringraziamenti: nessuna risposta", () => {
  for (const t of ["Ok", "ok!", "D'accord", "Merci", "merci beaucoup 🙏", "Grazie mille!", "👍", "🙏🙏", "Thank you", "Perfetto, grazie", "شكرا", "Va bene grazie."]) assert.equal(soloConferma(t), true, t);
});

test("domande e richieste vere: l'assistente le valuta", () => {
  for (const t of ["Quali sono gli orari?", "Ok ma quando posso venire?", "Grazie, mi serve un appuntamento", "Test", "Merci, et pour le passeport?", "", null]) assert.equal(soloConferma(t), false, String(t));
});
