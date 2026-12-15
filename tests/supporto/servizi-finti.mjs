/**
 * Servizi esterni FINTI per i test (porta 4010): Claude (Anthropic), WhatsApp Cloud API (Meta) e Callbell.
 * Le risposte sono fisse e prevedibili; nessuna chiamata esce verso internet.
 * GET /__registro restituisce tutte le richieste ricevute, POST /__azzera lo svuota.
 */
import http from "node:http";
import { costruisciInviata, costruisciPec, costruisciRicevuta, nuovoId } from "./pec.mjs";

const PORTA = Number(process.env.PORTA_SERVIZI_FINTI ?? 4010);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let registro = [];

// casella PEC finta: posta in arrivo e inviata, con le ricevute generate a ogni invio
let pec = { arrivo: [], inviate: [], uid: 0 };
const aggiungiPec = (cartella, raw, data = new Date()) => pec[cartella].push({ uid: ++pec.uid, raw: Buffer.from(raw), data });

const messaggio = (testo) => ({
  id: "msg_finto",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text: testo }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10 },
});

function rispostaAi(corpo) {
  const sys = typeof corpo.system === "string" ? corpo.system : "";
  const utente = JSON.stringify(corpo.messages ?? []);
  if (sys.includes("assistente WhatsApp")) {
    const ultimo = utente.split("CLIENTE:").pop();
    const semplice = /orari|orario/i.test(ultimo);
    return JSON.stringify(
      semplice
        ? {
            categoria: "informazioni_studio",
            rispondi_automaticamente: true,
            risposta: "Siamo aperti dal lunedì al venerdì 9-13 e 15-19.",
            messaggio_attesa: "",
            motivo: "Domanda sugli orari",
            lingua: "it",
          }
        : {
            categoria: "consulenza_legale",
            rispondi_automaticamente: false,
            risposta: "Buongiorno, per valutare il caso serve un appuntamento.",
            messaggio_attesa: "Abbiamo ricevuto il messaggio, un operatore ti risponderà a breve.",
            motivo: "Richiesta di valutazione legale",
            lingua: "it",
          },
    );
  }
  if (sys.includes("assistente organizzativo"))
    return JSON.stringify({
      attivita: [{ titolo: "Richiedere il CUD al cliente", descrizione: "Manca per il rinnovo", scadenza: null, priorita: "alta" }],
      appuntamenti: [{ titolo: "Impronte in Questura", tipo: "Questura – impronte", data: "2030-12-03", ora: "10:30", luogo: "Questura" }],
    });
  if (sys.includes("briefing mattutino")) return "PRIORITÀ DI OGGI:\n- Briefing di prova.";
  if (sys.includes("Abbini le colonne"))
    return JSON.stringify({
      abbinamenti: [
        { campo: "cognome", colonna: "COGNOME" },
        { campo: "nome", colonna: "NOME" },
        { campo: "codice_esterno", colonna: "CODCLI" },
        { campo: "telefono", colonna: "CELL" },
        { campo: "permesso_scadenza", colonna: "SCAD_PDS" },
        { campo: "codice_fiscale", colonna: "CF" },
      ],
    });
  if (sys.includes("ricevi SOLO il nome del file")) {
    // smistamento dai nomi: ogni riga è "codice<TAB>nome"
    const testo = typeof corpo.messages?.[0]?.content === "string" ? corpo.messages[0].content : "";
    return JSON.stringify({
      documenti: testo
        .split("\n")
        .filter(Boolean)
        .map((r) => ({ codice: r.split("\t")[0], cartella: "Famiglia" })),
    });
  }
  if (sys.includes("Abbini i nomi dei clienti")) {
    const testo = typeof corpo.messages?.[0]?.content === "string" ? corpo.messages[0].content : "";
    const scelte = [...testo.matchAll(/\(base: ([^,]+), motivo[^)]*\)\n\s+- chiave "([^"]+)"/g)].map((m) => ({ base: m[1], scelta: m[2], certo: true }));
    return JSON.stringify({ scelte });
  }
  if (sys.includes("addetto alla posta certificata")) {
    const testo = typeof corpo.messages?.[0]?.content === "string" ? corpo.messages[0].content : "";
    const cliente = testo.match(/client_id "([^"]+)"/)?.[1] ?? null;
    const pratica = testo.match(/pratica "([^"]+)"/)?.[1] ?? null;
    const ricevuta = /DIREZIONE: ricevuta/.test(testo);
    return JSON.stringify({
      client_id: cliente,
      case_id: pratica,
      certo: !!cliente,
      riassunto: "Riassunto di prova della PEC.",
      azione: ricevuta ? "Avvisare il cliente della comunicazione" : null,
      scadenza: null,
    });
  }
  if (sys.includes("archivista")) {
    // testo inviato insieme al file: pratiche aperte e documenti mancanti
    const c = corpo.messages?.[0]?.content;
    const testo = Array.isArray(c)
      ? c
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n")
      : String(c ?? "");
    const dubbio = /selfie/i.test(testo);
    let pratica = null,
      voce = null;
    for (const m of testo.matchAll(/^(\d+)\. .*\n\s+documenti ancora mancanti: (.*)$/gm)) {
      const v = [...m[2].matchAll(/«([^»]+)»/g)].map((x) => x[1]).find((x) => /passaporto/i.test(x));
      if (v) {
        pratica = Number(m[1]);
        voce = v;
      }
    }
    return JSON.stringify({
      tipo_documento: dubbio ? "Foto" : "Passaporto",
      riepilogo: dubbio ? "Foto di una persona, non è un documento." : "Passaporto intestato al cliente, scade nel 2030.",
      cartella_suggerita: "Documenti di identità",
      sicuro: !dubbio,
      pratica,
      voce_checklist: voce,
      scadenza: dubbio ? null : "2030-05-01",
      nome_file_suggerito: "Passaporto cliente",
    });
  }
  if (sys.includes("Estrai i dati"))
    return JSON.stringify({
      tipo_documento: "Passaporto",
      nome: "Amina",
      cognome: "Benali",
      sesso: "F",
      data_nascita: "1990-03-12",
      luogo_nascita: "Casablanca",
      cittadinanza: "Marocco",
      codice_fiscale: null,
      passaporto_numero: "AB1234567",
      passaporto_scadenza: "2030-05-01",
      permesso_tipo: null,
      permesso_numero: null,
      permesso_scadenza: null,
      indirizzo: null,
    });
  return "SITUAZIONE:\n- Riepilogo di prova.";
}

const callbell = new Map();

const json = (res, dati, stato = 200) => {
  res.writeHead(stato, { "content-type": "application/json" });
  res.end(JSON.stringify(dati));
};

http
  .createServer(async (req, res) => {
    let testo = "";
    for await (const c of req) testo += c;
    let corpo = {};
    try {
      corpo = testo ? JSON.parse(testo) : {};
    } catch {
      /* non JSON */
    }
    if (req.url === "/__registro") return json(res, registro);
    // Callbell finto: messaggi presenti in Callbell (anche quelli che il webhook non ha consegnato)
    if (req.url === "/__callbell/conversazione" && req.method === "POST") {
      callbell.set(corpo.contatto.uuid, corpo);
      return json(res, { ok: true });
    }
    if (req.url.startsWith("/cb/v1/contacts") && req.method === "GET") {
      const u = new URL(req.url, "http://x");
      const parti = u.pathname.split("/"); // ["", "cb", "v1", "contacts", uuid?, "messages"?]
      if (parti[5] === "messages") {
        const conv = callbell.get(parti[4]);
        const messaggi = [...(conv?.messaggi ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return json(res, { messages: messaggi, meta: { page: 1, pages: 1, next: null } });
      }
      const dal = u.searchParams.get("last_inbound_message_after") ?? "";
      const contacts = [...callbell.values()]
        .map((c) => ({
          ...c.contatto,
          lastInboundMessageAt:
            c.messaggi
              .filter((m) => m.status === "received")
              .map((m) => m.createdAt)
              .sort()
              .pop() ?? null,
        }))
        .filter((c) => c.lastInboundMessageAt && c.lastInboundMessageAt >= dal);
      return json(res, { contacts, meta: { page: 1, pages: 1, next: null } });
    }
    if (req.url === "/__azzera") return ((registro = []), (pec = { arrivo: [], inviate: [], uid: 0 }), callbell.clear(), json(res, { ok: true }));
    // le prove mettono una PEC nella casella finta
    if (req.url === "/__pec/arrivo" && req.method === "POST") {
      aggiungiPec("arrivo", await costruisciPec(corpo));
      return json(res, { ok: true });
    }
    if (req.url === "/__pec/inviate" && req.method === "POST") {
      aggiungiPec("inviate", await costruisciInviata(corpo));
      return json(res, { ok: true });
    }
    if (req.url.startsWith("/pec/arrivo") || req.url.startsWith("/pec/inviate")) {
      const u = new URL(req.url, "http://x");
      const cartella = u.pathname.endsWith("arrivo") ? "arrivo" : "inviate";
      const da = Number(u.searchParams.get("da") ?? 0);
      const dal = u.searchParams.get("dal");
      const limite = Number(u.searchParams.get("limite") ?? 50);
      const elenco = pec[cartella].filter((m) => m.uid > da && (da > 0 || !dal || m.data >= new Date(dal))).slice(0, limite);
      return json(
        res,
        elenco.map((m) => ({ uid: m.uid, raw: m.raw.toString("base64") })),
      );
    }
    if (req.url === "/pec/invia" && req.method === "POST") {
      const messageId = nuovoId("pec.test");
      const allegati = (corpo.allegati ?? []).map((a) => ({ filename: a.nome, content: Buffer.from(a.contenuto, "base64"), contentType: a.mime }));
      aggiungiPec("inviate", await costruisciInviata({ da: corpo.da, a: corpo.a, oggetto: corpo.oggetto, testo: corpo.testo, allegati, messageId }));
      const base = { riferimento: messageId, da: corpo.da, a: corpo.a, oggetto: corpo.oggetto };
      aggiungiPec("arrivo", await costruisciRicevuta({ ...base, tipo: "accettazione" }));
      aggiungiPec("arrivo", await costruisciRicevuta({ ...base, tipo: /errore/.test(corpo.a) ? "errore-consegna" : "avvenuta-consegna" }));
      return json(res, { messageId });
    }
    registro.push({ url: req.url, metodo: req.method, corpo });

    if (req.url.startsWith("/v1/messages")) return json(res, messaggio(rispostaAi(corpo)));
    if (req.url === "/cb/v1/messages/send") return json(res, { message: { uuid: "cb-out-" + Date.now() + Math.random(), status: "enqueued" } });
    if (req.url === "/cb/file.png" || req.url === "/file-media") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG);
    }
    if (req.method === "POST" && /\/messages$/.test(req.url)) return json(res, { messages: [{ id: "wamid.OUT" + Date.now() + Math.random() }] });
    if (req.method === "GET" && /^\/v\d+\.\d+\/[\w.-]+$/.test(req.url))
      return json(res, { url: `http://127.0.0.1:${PORTA}/file-media`, mime_type: "image/png", file_size: PNG.length });
    res.writeHead(404);
    res.end();
  })
  .listen(PORTA, "127.0.0.1", () => console.log(`Servizi finti in ascolto su ${PORTA}`));
