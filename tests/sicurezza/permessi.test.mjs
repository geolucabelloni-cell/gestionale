/**
 * Simulazione di accessi non autorizzati direttamente sul database (come farebbe un utente esperto
 * con la chiave pubblica). Ogni test DEVE risultare bloccato.
 * Richiede Supabase locale preparato con: node tests/supporto/prepara-db.mjs
 */
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { ADMIN } from "../supporto/ambiente.mjs";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const nuovo = () => createClient(URL_, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const PW = "Password123!";

/** Una lettura/modifica è "bloccata" se dà errore o non restituisce righe. */
const bloccato = (r) => !!r.error || !r.data || (Array.isArray(r.data) && r.data.length === 0);
const conErrore = (r) => !!r.error;

const d = {};
async function utente(email, ruolo, officeId) {
  const { data, error } = await admin.auth.admin.createUser({ email, password: PW, email_confirm: true });
  if (error) throw error;
  await admin.from("profiles").insert({ id: data.user.id, email, ruolo, office_id: officeId, nome_completo: email });
  const c = nuovo();
  await c.auth.signInWithPassword({ email, password: PW });
  return { c, id: data.user.id };
}

before(async () => {
  d.milano = (await admin.from("offices").select("id").eq("nome", "Sede di prova").single()).data.id;
  d.torino = (await admin.from("offices").insert({ nome: "Torino" }).select("id").single()).data.id;
  d.tor = await utente("titolare@torino.test", "titolare", d.torino);
  d.op = await utente("operatore@milano.test", "operatore", d.milano);
  d.adm = nuovo();
  await d.adm.auth.signInWithPassword({ email: ADMIN.email, password: ADMIN.password });
  const m = d.milano;
  d.cli = (await d.adm.from("clients").insert({ office_id: m, nome: "Amina", cognome: "Benali", telefono: "393331112222" }).select("id").single()).data.id;
  await d.adm.from("client_notes").insert({ client_id: d.cli, office_id: m, numero: 0, testo: "Nota riservata" });
  d.nota = (await admin.from("client_notes").select("id").eq("client_id", d.cli).single()).data.id;
  d.file = `${m}/${d.cli}/segreto.pdf`;
  await d.adm.storage.from("documenti").upload(d.file, new Blob(["%PDF-1.4"]), { contentType: "application/pdf" });
  d.doc = (await d.adm.from("documents").insert({ client_id: d.cli, office_id: m, nome: "segreto.pdf", storage_path: d.file }).select("id").single()).data.id;
  d.pratica = (await d.adm.from("cases").insert({ client_id: d.cli, office_id: m, tipo: "Rinnovo" }).select("id").single()).data.id;
  await d.adm.from("case_checklist").insert({ case_id: d.pratica, office_id: m, voce: "Passaporto" });
  await d.adm.from("tasks").insert({ office_id: m, titolo: "Attività", client_id: d.cli });
  await d.adm
    .from("appointments")
    .insert({ office_id: m, client_id: d.cli, titolo: "Appuntamento", inizio: "2030-12-01T09:00:00Z", fine: "2030-12-01T09:30:00Z" });
  await d.adm.from("document_templates").insert({ office_id: m, nome: "Modello sede", corpo: "x" });
  const pag = await d.adm.from("payments").insert({ client_id: d.cli, office_id: m, importo: 150, anno: 0, numero_ricevuta: 0 }).select("id").single();
  if (pag.error) throw pag.error;
  d.pagamento = pag.data.id;
  await admin
    .from("whatsapp_messages")
    .insert({ office_id: m, client_id: d.cli, telefono: "393331112222", direzione: "in", testo: "Messaggio originale", wa_message_id: "orig-1" });
  await admin.from("office_secrets").upsert({ office_id: m, wa_access_token: "TOKEN-SEGRETO", callbell_webhook_token: "segreto" });
  await admin.from("audit_log").insert({ office_id: m, user_id: d.op.id, azione: "test" });
});

const TABELLE = [
  "payments",
  "offices",
  "office_secrets",
  "profiles",
  "clients",
  "client_notes",
  "cases",
  "case_checklist",
  "folders",
  "documents",
  "whatsapp_messages",
  "audit_log",
  "appointments",
  "tasks",
  "document_templates",
  "checklist_templates",
  "conversazioni_whatsapp",
  "scadenze_permessi",
];

describe("1. sconosciuto senza login (con la chiave pubblica)", () => {
  const anon = nuovo();
  for (const t of TABELLE) test(`non legge ${t}`, async () => assert.ok(bloccato(await anon.from(t).select("*").limit(1))));
  test("non inserisce clienti", async () => assert.ok(conErrore(await anon.from("clients").insert({ office_id: d.milano, nome: "x", cognome: "y" }))));
  test("non usa la ricerca clienti", async () => assert.ok(bloccato(await anon.rpc("cerca_clienti", { termini: ["benali"] }))));
  test("non usa le funzioni interne", async () => assert.ok(conErrore(await anon.rpc("is_admin_rete"))));
  test("non scarica file", async () => assert.ok(conErrore(await anon.storage.from("documenti").download(d.file))));
  test("non elenca file", async () => assert.ok(bloccato(await anon.storage.from("documenti").list(`${d.milano}/${d.cli}`))));
});

describe("2. chi si registra da solo", () => {
  const reg = nuovo();
  let id = null;
  before(async () => {
    const r = await reg.auth.signUp({ email: "intruso@test.local", password: PW });
    id = r.data.user?.id ?? null;
  });
  for (const t of ["clients", "client_notes", "documents", "whatsapp_messages", "offices", "profiles", "tasks"])
    test(`non legge ${t}`, async () => assert.ok(bloccato(await reg.from(t).select("*"))));
  test("non si crea un profilo da amministratore", async () =>
    assert.ok(!id || conErrore(await reg.from("profiles").insert({ id, ruolo: "admin_rete", office_id: d.milano }))));
  test("non crea sedi", async () => assert.ok(conErrore(await reg.from("offices").insert({ nome: "falsa" }))));
});

describe("3. titolare di un'altra sede", () => {
  const c = () => d.tor.c;
  for (const t of [
    "clients",
    "client_notes",
    "cases",
    "case_checklist",
    "documents",
    "folders",
    "whatsapp_messages",
    "appointments",
    "tasks",
    "audit_log",
    "office_secrets",
    "document_templates",
  ])
    test(`non legge ${t} dell'altra sede`, async () => assert.ok(bloccato(await c().from(t).select("*").eq("office_id", d.milano))));
  test("la ricerca non trova clienti dell'altra sede", async () => {
    const r = await c().rpc("cerca_clienti", { termini: ["benali"], nel_diario: true });
    assert.ok(bloccato(r));
  });
  test("la ricerca nel diario non trova note dell'altra sede", async () =>
    assert.ok(bloccato(await c().rpc("cerca_clienti", { termini: ["riservata"], nel_diario: true }))));
  test("non aggiunge etichette ai clienti dell'altra sede", async () => {
    const r = await c().rpc("aggiungi_etichette", { dati: [{ id: d.cli, tags: ["HACK"] }] });
    const { data } = await admin.from("clients").select("tags").eq("id", d.cli).single();
    assert.ok(!data.tags.includes("HACK") && (r.error || r.data === 0));
  });
  test("non modifica clienti dell'altra sede", async () => assert.ok(bloccato(await c().from("clients").update({ nome: "HACK" }).eq("id", d.cli).select())));
  test("non sposta clienti nella propria sede", async () =>
    assert.ok(bloccato(await c().from("clients").update({ office_id: d.torino }).eq("id", d.cli).select())));
  test("non scrive note sui clienti dell'altra sede", async () =>
    assert.ok(conErrore(await c().from("client_notes").insert({ client_id: d.cli, office_id: d.torino, numero: 0, testo: "x" }))));
  test("non crea attività nell'altra sede", async () => assert.ok(conErrore(await c().from("tasks").insert({ office_id: d.milano, titolo: "x" }))));
  test("non crea attività sui clienti dell'altra sede", async () => assert.ok(conErrore(await c().from("tasks").insert({ client_id: d.cli, titolo: "x" }))));
  test("non modifica la checklist dell'altra sede", async () =>
    assert.ok(conErrore(await c().from("case_checklist").insert({ case_id: d.pratica, office_id: d.torino, voce: "x" }))));
  test("non scarica file", async () => assert.ok(conErrore(await c().storage.from("documenti").download(d.file))));
  test("non carica file nella cartella dell'altra sede", async () =>
    assert.ok(
      conErrore(
        await c()
          .storage.from("documenti")
          .upload(`${d.milano}/x.pdf`, new Blob(["x"])),
      ),
    ));
  test("non cancella file", async () => assert.ok(bloccato(await c().storage.from("documenti").remove([d.file]))));
  test("non crea link di download", async () => assert.ok(conErrore(await c().storage.from("documenti").createSignedUrl(d.file, 60))));
  test("non registra documenti che puntano ai file dell'altra sede", async () =>
    assert.ok(conErrore(await c().from("documents").insert({ client_id: d.cli, office_id: d.torino, nome: "x", storage_path: d.file }))));
  test("non vede gli incassi dell'altra sede", async () => assert.ok(bloccato(await c().from("payments").select("*").eq("office_id", d.milano))));
  test("non registra incassi su clienti dell'altra sede", async () =>
    assert.ok(conErrore(await c().from("payments").insert({ client_id: d.cli, office_id: d.torino, importo: 1, anno: 0, numero_ricevuta: 0 }))));
  test("non annulla incassi dell'altra sede", async () =>
    assert.ok(bloccato(await c().from("payments").update({ annullato: true, annullato_motivo: "x" }).eq("id", d.pagamento).select())));
  test("non modifica l'altra sede", async () => assert.ok(bloccato(await c().from("offices").update({ nome: "HACK" }).eq("id", d.milano).select())));
  test("non cambia il numero WhatsApp della propria sede", async () =>
    assert.ok(conErrore(await c().from("offices").update({ wa_phone_number_id: "RUBATO" }).eq("id", d.torino))));
  test("non attiva/disattiva la propria sede", async () => assert.ok(conErrore(await c().from("offices").update({ attiva: false }).eq("id", d.torino))));
  test("non modifica i modelli della rete", async () =>
    assert.ok(bloccato(await c().from("document_templates").update({ corpo: "HACK" }).is("office_id", null).select())));
  test("non crea modelli per tutta la rete", async () =>
    assert.ok(conErrore(await c().from("document_templates").insert({ office_id: null, nome: "x", corpo: "x" }))));
  test("non accende l'importazione da TeamSystem", async () =>
    assert.ok(bloccato(await c().from("impostazioni_rete").update({ valore: true }).eq("chiave", "importazione_attiva").select())));
  test("non si promuove sede centrale", async () =>
    assert.ok(bloccato(await c().from("profiles").update({ ruolo: "admin_rete" }).eq("id", d.tor.id).select())));
  test("non si sposta in un'altra sede", async () =>
    assert.ok(bloccato(await c().from("profiles").update({ office_id: d.milano }).eq("id", d.tor.id).select())));
});

describe("4. operatore oltre il proprio ruolo", () => {
  const c = () => d.op.c;
  test("non elimina clienti", async () => assert.ok(bloccato(await c().from("clients").delete().eq("id", d.cli).select())));
  test("non elimina note del diario", async () => assert.ok(bloccato(await c().from("client_notes").delete().eq("id", d.nota).select())));
  test("non modifica note del diario", async () => assert.ok(bloccato(await c().from("client_notes").update({ testo: "falsa" }).eq("id", d.nota).select())));
  test("non riscrive messaggi WhatsApp", async () =>
    assert.ok(conErrore(await c().from("whatsapp_messages").update({ testo: "falso" }).eq("office_id", d.milano))));
  test("non cambia il file di un documento", async () => assert.ok(conErrore(await c().from("documents").update({ storage_path: "altro" }).eq("id", d.doc))));
  test("non sposta documenti su altri clienti", async () => assert.ok(conErrore(await c().from("documents").update({ client_id: d.cli }).eq("id", d.doc))));
  test("non modifica l'importo di un incasso", async () => assert.ok(conErrore(await c().from("payments").update({ importo: 1 }).eq("id", d.pagamento))));
  test("non cancella un incasso", async () => assert.ok(bloccato(await c().from("payments").delete().eq("id", d.pagamento).select())));
  test("non annulla un incasso (solo il titolare)", async () =>
    assert.ok(bloccato(await c().from("payments").update({ annullato: true, annullato_motivo: "x" }).eq("id", d.pagamento).select())));
  test("non sceglie da sé il numero di ricevuta", async () => {
    const r = await c()
      .from("payments")
      .insert({ client_id: d.cli, office_id: d.milano, importo: 10, anno: 2000, numero_ricevuta: 999 })
      .select("numero_ricevuta, anno")
      .single();
    assert.ok(r.error || (r.data.numero_ricevuta !== 999 && r.data.anno !== 2000));
  });
  test("non legge i token WhatsApp", async () => assert.ok(bloccato(await c().from("office_secrets").select("*"))));
  test("non modifica la sede", async () => assert.ok(bloccato(await c().from("offices").update({ nome: "x" }).eq("id", d.milano).select())));
  test("non modifica i modelli della sede", async () =>
    assert.ok(bloccato(await c().from("document_templates").update({ corpo: "x" }).eq("office_id", d.milano).select())));
  test("non cancella il registro attività", async () => assert.ok(bloccato(await c().from("audit_log").delete().eq("office_id", d.milano).select())));
  test("non modifica il registro attività", async () => assert.ok(conErrore(await c().from("audit_log").update({ azione: "x" }).eq("office_id", d.milano))));
  test("non legge il registro attività", async () => assert.ok(bloccato(await c().from("audit_log").select("*"))));
  test("non si promuove titolare", async () => assert.ok(bloccato(await c().from("profiles").update({ ruolo: "titolare" }).eq("id", d.op.id).select())));
  test("non crea profili", async () => assert.ok(conErrore(await c().from("profiles").insert({ id: d.op.id, ruolo: "admin_rete" }))));
});

describe("5. integrità", () => {
  test("il messaggio WhatsApp è rimasto quello originale", async () => {
    const { data } = await admin.from("whatsapp_messages").select("testo").eq("wa_message_id", "orig-1").single();
    assert.equal(data.testo, "Messaggio originale");
  });
  test("l'incasso è rimasto intatto", async () => {
    const { data } = await admin.from("payments").select("importo, annullato").eq("id", d.pagamento).single();
    assert.deepEqual(data, { importo: 150, annullato: false });
  });
  test("le etichette si aggiungono senza doppioni (sede centrale)", async () => {
    await d.adm.rpc("aggiungi_etichette", { dati: [{ id: d.cli, tags: ["1922SS", "1922SS"] }] });
    const r = await d.adm.rpc("aggiungi_etichette", { dati: [{ id: d.cli, tags: ["1922SS"] }] });
    const { data } = await admin.from("clients").select("tags").eq("id", d.cli).single();
    assert.deepEqual(data.tags, ["1922SS"]);
    assert.equal(r.data, 0);
  });
  test("il cliente non è stato modificato né spostato", async () => {
    const { data } = await admin.from("clients").select("nome, office_id").eq("id", d.cli).single();
    assert.deepEqual(data, { nome: "Amina", office_id: d.milano });
  });
  test("un utente disattivato perde subito l'accesso", async () => {
    await admin.from("profiles").update({ attivo: false }).eq("id", d.op.id);
    assert.ok(bloccato(await d.op.c.from("clients").select("*")));
  });
});

describe("6. cestino dei documenti", () => {
  // operatore attivo della stessa sede (quello del gruppo 5 viene disattivato)
  before(async () => (d.op2 = await utente("operatore2@milano.test", "operatore", d.milano)));
  const op = () => d.op2.c;
  const esiste = async () => !!(await admin.from("documents").select("id").eq("id", d.doc).maybeSingle()).data;
  const fileEsiste = async () => !(await admin.storage.from("documenti").download(d.file)).error;

  test("l'operatore non cancella definitivamente un documento", async () => {
    await op().from("documents").delete().eq("id", d.doc);
    assert.ok(await esiste());
  });
  test("l'operatore non cancella il file di un documento registrato", async () => {
    await op().storage.from("documenti").remove([d.file]);
    assert.ok(await fileEsiste());
  });
  test("l'operatore non sovrascrive il file di un documento registrato", async () =>
    assert.ok(
      conErrore(
        await op()
          .storage.from("documenti")
          .upload(d.file, new Blob(["falso"]), { upsert: true }),
      ),
    ));
  test("non si può segnare a mano un documento come eliminato", async () =>
    assert.ok(conErrore(await op().from("documents").update({ eliminato_at: new Date().toISOString() }).eq("id", d.doc))));
  test("un caricamento non registrato si può ancora rimuovere", async () => {
    const orfano = `${d.milano}/${d.cli}/orfano.pdf`;
    await op()
      .storage.from("documenti")
      .upload(orfano, new Blob(["x"]));
    await op().storage.from("documenti").remove([orfano]);
    assert.ok((await admin.storage.from("documenti").download(orfano)).error);
  });
  test("l'altra sede non sposta nel cestino i documenti di Milano", async () =>
    assert.ok(conErrore(await d.tor.c.rpc("cestina_documento", { documento: d.doc }))));
  test("cestino e ripristino nella propria sede", async () => {
    assert.ok(!(await op().rpc("cestina_documento", { documento: d.doc })).error);
    assert.ok(bloccato(await op().from("documents").select("id").eq("id", d.doc)), "nel cestino non compare più");
    assert.ok(await fileEsiste(), "il file resta");
    assert.equal((await op().rpc("documenti_cestino", { cliente: d.cli })).data.length, 1);
    assert.equal((await d.tor.c.rpc("documenti_cestino", {})).data.length, 0, "l'altra sede non vede il cestino");
    assert.ok(conErrore(await d.tor.c.rpc("ripristina_documento", { documento: d.doc })));
    await op().storage.from("documenti").remove([d.file]);
    assert.ok(await fileEsiste(), "il file nel cestino non si cancella dal browser");
    assert.ok(!(await op().rpc("ripristina_documento", { documento: d.doc })).error);
    assert.ok(!bloccato(await op().from("documents").select("id").eq("id", d.doc)));
  });
});

describe("7. cestino di clienti e pratiche", () => {
  const op = () => d.op2.c;
  const vede = async (c, tabella, campo, valore) => !bloccato(await c.from(tabella).select("id").eq(campo, valore));

  test("l'operatore non sposta clienti nel cestino", async () => assert.ok(conErrore(await op().rpc("cestina_cliente", { cliente: d.cli }))));
  test("il titolare dell'altra sede non sposta nel cestino i clienti di Milano", async () =>
    assert.ok(conErrore(await d.tor.c.rpc("cestina_cliente", { cliente: d.cli }))));
  test("non si segna a mano un cliente come eliminato", async () => {
    await op().from("clients").update({ eliminato_at: new Date().toISOString() }).eq("id", d.cli);
    assert.equal((await admin.from("clients").select("eliminato_at").eq("id", d.cli).single()).data.eliminato_at, null);
  });
  test("cliente nel cestino: sparisce con tutto il contenuto, poi si ripristina", async () => {
    assert.ok(!(await d.adm.rpc("cestina_cliente", { cliente: d.cli })).error);
    for (const [t, campo] of [
      ["clients", "id"],
      ["client_notes", "client_id"],
      ["cases", "client_id"],
      ["documents", "client_id"],
      ["payments", "client_id"],
      ["appointments", "client_id"],
      ["tasks", "client_id"],
    ])
      assert.ok(!(await vede(op(), t, campo, d.cli)), `${t} ancora visibile`);
    assert.ok(!(await vede(op(), "case_checklist", "case_id", d.pratica)), "checklist ancora visibile");
    assert.ok(
      conErrore(await op().from("client_notes").insert({ client_id: d.cli, office_id: d.milano, numero: 0, testo: "nota fantasma" })),
      "nota su cliente nel cestino",
    );
    assert.ok(conErrore(await op().rpc("ripristina_cliente", { cliente: d.cli })), "l'operatore non ripristina clienti");
    const elenco = (await op().rpc("cestino_elenco")).data;
    assert.ok(elenco.some((v) => v.tipo === "cliente" && v.id === d.cli));
    assert.equal((await d.tor.c.rpc("cestino_elenco")).data.length, 0, "l'altra sede non vede il cestino");
    assert.ok(!(await d.adm.rpc("ripristina_cliente", { cliente: d.cli })).error);
    for (const t of ["client_notes", "cases", "documents", "payments", "appointments"]) assert.ok(await vede(op(), t, "client_id", d.cli), `${t} non tornato`);
  });
  test("pratica nel cestino: sparisce con la checklist, poi si ripristina", async () => {
    assert.ok(conErrore(await d.tor.c.rpc("cestina_pratica", { pratica: d.pratica })), "l'altra sede non la tocca");
    assert.ok(!(await op().rpc("cestina_pratica", { pratica: d.pratica })).error);
    assert.ok(!(await vede(op(), "cases", "id", d.pratica)));
    assert.ok(!(await vede(op(), "case_checklist", "case_id", d.pratica)));
    assert.ok(!(await op().rpc("ripristina_pratica", { pratica: d.pratica })).error);
    assert.ok(await vede(op(), "case_checklist", "case_id", d.pratica));
  });
});

describe("8. spazio di backup", () => {
  const percorso = () => `${d.milano}/${d.cli}/segreto.pdf`;
  before(async () => {
    await admin.storage.from("backup").upload(percorso(), new Blob(["%PDF-1.4"]), { upsert: true });
  });
  for (const [chi, c] of [
    ["sede centrale", () => d.adm],
    ["operatore", () => d.op2.c],
    ["altra sede", () => d.tor.c],
    ["anonimo", () => nuovo()],
  ]) {
    test(`${chi}: non scarica copie`, async () => assert.ok(conErrore(await c().storage.from("backup").download(percorso()))));
    test(`${chi}: non elenca copie`, async () => assert.ok(bloccato(await c().storage.from("backup").list(`${d.milano}/${d.cli}`))));
    test(`${chi}: non cancella copie`, async () => {
      await c().storage.from("backup").remove([percorso()]);
      assert.ok(!(await admin.storage.from("backup").download(percorso())).error);
    });
    test(`${chi}: non scrive nello spazio di backup`, async () =>
      assert.ok(
        conErrore(
          await c()
            .storage.from("backup")
            .upload(`dati/finto.zip`, new Blob(["x"])),
        ),
      ));
  }
});

describe("9. pipeline dei contatti", () => {
  before(async () => {
    d.opp = (
      await admin.from("opportunita").insert({ office_id: d.milano, nominativo: "Contatto riservato", telefono: "390001112233" }).select("id").single()
    ).data.id;
  });
  test("anonimo non legge la pipeline", async () => assert.ok(bloccato(await nuovo().from("opportunita").select("*"))));
  test("l'altra sede non legge le schede di Milano", async () => assert.ok(bloccato(await d.tor.c.from("opportunita").select("id").eq("id", d.opp))));
  test("l'altra sede non le sposta", async () =>
    assert.ok(bloccato(await d.tor.c.from("opportunita").update({ fase: "perso", motivo_perso: "x" }).eq("id", d.opp).select())));
  test("l'altra sede non le crea a nome di Milano", async () =>
    assert.ok(conErrore(await d.tor.c.from("opportunita").insert({ office_id: d.milano, nominativo: "x" }))));
  test("l'altra sede non legge lo storico", async () => assert.ok(bloccato(await d.tor.c.from("opportunita_storico").select("*").eq("opportunita_id", d.opp))));
  test("nessuno riscrive lo storico dei passaggi", async () => {
    assert.ok(conErrore(await d.op2.c.from("opportunita_storico").insert({ opportunita_id: d.opp, office_id: d.milano, a: "pratica_aperta" })));
    await d.op2.c.from("opportunita_storico").delete().eq("opportunita_id", d.opp);
    assert.equal((await admin.from("opportunita_storico").select("id").eq("opportunita_id", d.opp)).data.length, 1);
  });
  test("l'operatore della sede la vede e la sposta", async () => {
    assert.ok(!bloccato(await d.op2.c.from("opportunita").update({ fase: "da_richiamare", prossimo_contatto: "2030-01-01" }).eq("id", d.opp).select()));
    const st = (await d.op2.c.from("opportunita_storico").select("da, a, automatico, user_id").eq("opportunita_id", d.opp).order("id")).data;
    assert.deepEqual(
      st.map((x) => [x.da, x.a, x.automatico]),
      [
        [null, "nuovo", false],
        ["nuovo", "da_richiamare", false],
      ],
    );
    assert.equal(st[1].user_id, d.op2.id);
  });
});

describe("10. operazioni consentite (non devono essere bloccate)", () => {
  test("la sede centrale crea una nuova sede e la rilegge subito", async () => {
    const r = await d.adm.from("offices").insert({ nome: "Sede creata dalla rete" }).select("id").single();
    assert.ok(!r.error, r.error?.message);
    await admin.from("offices").delete().eq("id", r.data.id);
  });
  test("il titolare di una sede non può creare sedi", async () => assert.ok(conErrore(await d.tor.c.from("offices").insert({ nome: "Abusiva" }).select("id"))));
});

describe("11. PEC", () => {
  before(async () => {
    const m = d.milano;
    await admin.from("office_secrets").upsert({ office_id: m, pec_password_cifrata: "v1.CIFRATA" });
    d.pecPath = `${m}/prova.eml`;
    await admin.storage.from("pec").upload(d.pecPath, new Blob(["From: x"]), { contentType: "message/rfc822" });
    d.pec = (
      await admin
        .from("pec_messaggi")
        .insert({
          office_id: m,
          direzione: "in",
          tipo: "posta-certificata",
          message_id: "sic-1@pec.test",
          oggetto: "Riservata",
          storage_path: d.pecPath,
          client_id: d.cli,
        })
        .select("id")
        .single()
    ).data.id;
    d.sollecito = (
      await admin
        .from("pec_solleciti")
        .insert({ office_id: m, client_id: d.cli, destinatario: "ufficio@pec.test", oggetto: "Sollecito", testo: "x", prossimo_invio: "2030-01-01" })
        .select("id")
        .single()
    ).data.id;
  });
  const anon = nuovo();
  test("chi non ha fatto l'accesso non legge le PEC", async () => assert.ok(bloccato(await anon.from("pec_messaggi").select("*"))));
  test("l'altra sede non legge le PEC", async () => assert.ok(bloccato(await d.tor.c.from("pec_messaggi").select("*").eq("office_id", d.milano))));
  test("l'altra sede non legge i solleciti", async () => assert.ok(bloccato(await d.tor.c.from("pec_solleciti").select("*").eq("office_id", d.milano))));
  test("l'altra sede non modifica i solleciti", async () =>
    assert.ok(bloccato(await d.tor.c.from("pec_solleciti").update({ destinatario: "hack@x.it" }).eq("id", d.sollecito).select())));
  test("l'altra sede non crea solleciti sui clienti della sede", async () =>
    assert.ok(
      conErrore(
        await d.tor.c
          .from("pec_solleciti")
          .insert({ office_id: d.torino, client_id: d.cli, destinatario: "a@b.it", oggetto: "x", testo: "x", prossimo_invio: "2030-01-01" }),
      ),
    ));
  test("l'operatore non collega una PEC a un cliente a mano sul database (lo fa il server, con i controlli)", async () =>
    assert.ok(conErrore(await d.op2.c.from("pec_messaggi").update({ client_id: null }).eq("id", d.pec))));
  test("l'altra sede non si assegna le PEC", async () =>
    assert.ok(bloccato(await d.tor.c.from("pec_messaggi").update({ smistamento: "ignorata" }).eq("id", d.pec).select())));
  test("nessuno legge la password PEC, nemmeno la sede centrale", async () => {
    for (const c of [d.adm, d.op2.c, d.tor.c]) assert.ok(bloccato(await c.from("office_secrets").select("pec_password_cifrata")));
  });
  test("nessuno scarica dal bucket delle PEC direttamente", async () => {
    for (const c of [anon, d.op2.c, d.tor.c]) assert.ok(conErrore(await c.storage.from("pec").download(d.pecPath)));
  });
  test("l'operatore non riscrive il testo di una PEC (vale come prova)", async () =>
    assert.ok(conErrore(await d.op2.c.from("pec_messaggi").update({ testo: "falso" }).eq("id", d.pec))));
  test("l'operatore non inventa PEC", async () =>
    assert.ok(
      conErrore(await d.op2.c.from("pec_messaggi").insert({ office_id: d.milano, direzione: "in", tipo: "posta-certificata", message_id: "falsa@x" })),
    ));
  test("l'operatore non cambia contatori e date dei solleciti", async () =>
    assert.ok(conErrore(await d.op2.c.from("pec_solleciti").update({ invii: 99 }).eq("id", d.sollecito))));
  test("l'operatore assegna una PEC (consentito)", async () =>
    assert.ok(!bloccato(await d.op2.c.from("pec_messaggi").update({ smistamento: "smistata" }).eq("id", d.pec).select("id"))));
  test("l'operatore programma un sollecito (consentito)", async () => {
    const r = await d.op2.c
      .from("pec_solleciti")
      .insert({
        office_id: "00000000-0000-0000-0000-000000000000",
        client_id: d.cli,
        destinatario: "a@pec.it",
        oggetto: "x",
        testo: "x",
        prossimo_invio: "2030-01-01",
      })
      .select("office_id")
      .single();
    assert.ok(!r.error, r.error?.message);
    assert.equal(r.data.office_id, d.milano);
  });
});

describe("12. doppio controllo all'accesso", () => {
  const TABELLE_MFA = [
    "clients",
    "client_notes",
    "cases",
    "documents",
    "payments",
    "appointments",
    "tasks",
    "whatsapp_messages",
    "pec_messaggi",
    "profiles",
    "offices",
  ];
  before(async () => {
    const { codiceTotp } = await import("../supporto/totp.mjs");
    // l'utente collega l'app (sessione completa), poi rientra con la sola password
    d.mfa = await utente("conapp@milano.test", "titolare", d.milano);
    const { data: f } = await d.mfa.c.auth.mfa.enroll({ factorType: "totp" });
    const v = await d.mfa.c.auth.mfa.challengeAndVerify({ factorId: f.id, code: codiceTotp(f.totp.secret) });
    if (v.error) throw v.error;
    d.mfaCompleta = d.mfa.c;
    d.soloPassword = nuovo();
    await d.soloPassword.auth.signInWithPassword({ email: "conapp@milano.test", password: PW });
  });
  for (const t of TABELLE_MFA)
    test(`con la sola password (app collegata) non legge ${t}`, async () => {
      const r = await d.soloPassword.from(t).select("*").neq("id", d.mfa.id);
      assert.ok(bloccato(r), `${t}: ${r.data?.length} righe`);
    });
  test("con la sola password non scarica file", async () => assert.ok(conErrore(await d.soloPassword.storage.from("documenti").download(d.file))));
  test("con la sola password non usa la ricerca", async () => assert.ok(bloccato(await d.soloPassword.rpc("cerca_clienti", { termini: ["benali"] }))));
  test("con la sola password non scrive", async () =>
    assert.ok(conErrore(await d.soloPassword.from("client_notes").insert({ client_id: d.cli, office_id: d.milano, numero: 0, testo: "x" }))));
  test("con la sola password non manda clienti nel cestino", async () => {
    await d.soloPassword.rpc("cestina_cliente", { cliente: d.cli }).then(
      () => {},
      () => {},
    );
    const { data } = await admin.from("clients").select("eliminato_at").eq("id", d.cli).single();
    assert.equal(data.eliminato_at, null);
  });
  test("con il codice dell'app legge i dati della sua sede (consentito)", async () =>
    assert.ok(!bloccato(await d.mfaCompleta.from("clients").select("id").eq("id", d.cli))));
  test("chi non è sede centrale non rende facoltativo il doppio controllo", async () =>
    assert.ok(bloccato(await d.mfaCompleta.from("impostazioni_rete").update({ valore: false }).eq("chiave", "mfa_obbligatoria").select())));
  test("obbligatorio per tutti: chi non ha l'app non vede nulla finché non la collega", async () => {
    await admin.from("impostazioni_rete").upsert({ chiave: "mfa_obbligatoria", valore: true });
    try {
      const r = await d.op2.c.from("clients").select("id");
      assert.ok(bloccato(r));
    } finally {
      await admin.from("impostazioni_rete").upsert({ chiave: "mfa_obbligatoria", valore: false });
    }
    assert.ok(!bloccato(await d.op2.c.from("clients").select("id").eq("id", d.cli)));
  });
});

describe("13. registro degli accessi", () => {
  before(async () => {
    await admin.from("tentativi_accesso").insert({ email: "qualcuno@test.local", riuscito: false, ip: "10.0.0.1" });
  });
  for (const [chi, c] of [
    ["sede centrale", () => d.adm],
    ["titolare", () => d.tor.c],
    ["anonimo", () => nuovo()],
  ])
    test(`${chi}: non legge né scrive i tentativi di accesso (solo il server)`, async () => {
      assert.ok(bloccato(await c().from("tentativi_accesso").select("*")));
      assert.ok(conErrore(await c().from("tentativi_accesso").insert({ email: "x@x.it", riuscito: true })));
      assert.ok(bloccato(await c().from("tentativi_accesso").delete().eq("email", "qualcuno@test.local").select()));
    });
});

describe("14. ricerca veloce e conversazioni WhatsApp", () => {
  before(async () => {
    await admin
      .from("clients")
      .update({ tags: ["9876ss"], note_generali: "Altri telefoni (da TeamSystem): +393409990000" })
      .eq("id", d.cli);
    await admin
      .from("whatsapp_messages")
      .insert({
        office_id: d.milano,
        client_id: d.cli,
        telefono: "393331112222",
        direzione: "in",
        testo: "Domanda",
        wa_message_id: "conv-1",
        da_gestire: true,
      });
  });
  test("l'altra sede non trova il cliente per etichetta, note o telefono", async () => {
    for (const parola of ["9876ss", "3409990000", "benali", "riservata"]) {
      const r = await d.tor.c.rpc("cerca_clienti", { termini: [parola], nel_diario: true });
      assert.ok(bloccato(r), parola);
    }
  });
  test("la funzione interna di ricerca non restituisce clienti dell'altra sede", async () => {
    const r = await d.tor.c.rpc("ids_per_parola", { w: "9876ss", nel_diario: true });
    assert.ok(bloccato(r));
  });
  test("chi non ha fatto l'accesso non usa la funzione interna di ricerca", async () =>
    assert.ok(conErrore(await nuovo().rpc("ids_per_parola", { w: "benali", nel_diario: true }))));
  test("la propria sede trova il cliente per etichetta (consentito)", async () => {
    const r = await d.op2.c.rpc("cerca_clienti", { termini: ["9876ss"], nel_diario: false });
    assert.ok(!bloccato(r) && r.data.some((c) => c.id === d.cli));
  });
  test("l'altra sede non vede le conversazioni WhatsApp", async () => {
    assert.ok(bloccato(await d.tor.c.from("conversazioni_whatsapp").select("*").eq("office_id", d.milano)));
    assert.ok(bloccato(await d.tor.c.from("conversazioni_wa").select("*").eq("office_id", d.milano)));
  });
  test("nessuno modifica a mano l'elenco delle conversazioni", async () => {
    assert.ok(conErrore(await d.op2.c.from("conversazioni_wa").update({ da_gestire: 0 }).eq("office_id", d.milano)));
    assert.ok(conErrore(await d.op2.c.rpc("aggiorna_conversazione_wa", { o: d.milano, t: "393331112222" })));
  });
  test("la conversazione si aggiorna da sola con i messaggi", async () => {
    const leggi = async () =>
      (await admin.from("conversazioni_wa").select("da_gestire, ultimo_testo").eq("office_id", d.milano).eq("telefono", "393331112222").single()).data;
    assert.equal((await leggi()).ultimo_testo, "Domanda");
    assert.ok((await leggi()).da_gestire >= 1);
    await admin.from("whatsapp_messages").update({ da_gestire: false }).eq("office_id", d.milano).eq("telefono", "393331112222");
    assert.equal((await leggi()).da_gestire, 0);
  });
});

describe("15. ricerca dal server", () => {
  test("il server (smistamento PEC e WhatsApp) trova i clienti di ogni sede", async () => {
    const r = await admin.rpc("cerca_clienti", { termini: ["benali"], nel_diario: false });
    assert.ok(!bloccato(r) && r.data.some((c) => c.id === d.cli));
  });
});

describe("16. pagamenti storici senza ricevuta", () => {
  test("un operatore non può registrare un incasso senza numero di ricevuta (fingendolo importato)", async () => {
    const r = await d.op2.c
      .from("payments")
      .insert({ client_id: d.cli, office_id: d.milano, importo: 50, anno: 0, numero_ricevuta: 0, codice_esterno: "ts-nota:finto" })
      .select("numero_ricevuta")
      .single();
    assert.ok(r.error || (r.data && r.data.numero_ricevuta !== null), "deve avere un numero di ricevuta");
  });
  test("la sede centrale (importazione) li registra senza ricevuta", async () => {
    const r = await d.adm
      .from("payments")
      .insert({ client_id: d.cli, office_id: d.milano, importo: 50, anno: 0, numero_ricevuta: 0, codice_esterno: "ts-nota:vero" })
      .select("numero_ricevuta")
      .single();
    assert.ok(!r.error, r.error?.message);
    assert.equal(r.data.numero_ricevuta, null);
  });
});

describe("17. correzione dei pagamenti storici", () => {
  before(async () => {
    d.storico = (
      await d.adm
        .from("payments")
        .insert({ client_id: d.cli, office_id: d.milano, importo: 70, anno: 0, numero_ricevuta: 0, codice_esterno: "ts-nota:corr" })
        .select("id")
        .single()
    ).data.id;
  });
  const modifica = (c, id) =>
    c.rpc("modifica_pagamento_storico", { id_pagamento: id, nuovo_importo: 1, nuova_data: "2024-01-01", nuovo_metodo: "contanti", nuova_descrizione: "hack" });
  test("l'operatore non corregge né elimina pagamenti storici", async () => {
    assert.ok(conErrore(await modifica(d.op2.c, d.storico)));
    assert.ok(conErrore(await d.op2.c.rpc("elimina_pagamento_storico", { id_pagamento: d.storico })));
  });
  test("il titolare di un'altra sede non li tocca", async () => {
    assert.ok(conErrore(await modifica(d.tor.c, d.storico)));
    assert.ok(conErrore(await d.tor.c.rpc("elimina_pagamento_storico", { id_pagamento: d.storico })));
  });
  test("un incasso con ricevuta non si corregge così (si annulla)", async () => assert.ok(conErrore(await modifica(d.adm, d.pagamento))));
  test("importo e dati restano quelli originali dopo i tentativi", async () => {
    const { data } = await admin.from("payments").select("importo, descrizione").eq("id", d.storico).single();
    assert.equal(Number(data.importo), 70);
    const { data: ric } = await admin.from("payments").select("importo").eq("id", d.pagamento).single();
    assert.equal(Number(ric.importo), 150);
  });
  test("la sede centrale corregge un pagamento storico (consentito)", async () => {
    assert.ok(!conErrore(await modifica(d.adm, d.storico)));
    const { data } = await admin.from("payments").select("importo").eq("id", d.storico).single();
    assert.equal(Number(data.importo), 1);
  });
});

describe("18. utenti su più sedi e clienti spostati tra sedi", () => {
  before(async () => {
    d.asti = (await admin.from("offices").insert({ nome: "Asti" }).select("id").single()).data.id;
    d.collab = await utente("collaboratore@torino-asti.test", "operatore", d.torino);
    await admin.from("profili_sedi").insert([
      { profile_id: d.collab.id, office_id: d.torino },
      { profile_id: d.collab.id, office_id: d.asti },
    ]);
    d.cliTorino = (await admin.from("clients").insert({ office_id: d.torino, nome: "Tino", cognome: "Torinese" }).select("id").single()).data.id;
    d.cliAsti = (await admin.from("clients").insert({ office_id: d.asti, nome: "Asia", cognome: "Astigiana" }).select("id").single()).data.id;
    // cliente di Milano con un file, che la sede centrale sposterà ad Asti
    d.cliSposta = (await admin.from("clients").insert({ office_id: d.milano, nome: "Mario", cognome: "Spostato" }).select("id").single()).data.id;
    d.fileSposta = `${d.milano}/${d.cliSposta}/passaporto.pdf`;
    await admin.storage.from("documenti").upload(d.fileSposta, new Blob(["%PDF-1.4"]), { contentType: "application/pdf" });
    await admin.from("documents").insert({ client_id: d.cliSposta, office_id: d.milano, nome: "passaporto.pdf", storage_path: d.fileSposta });
    await admin.from("cases").insert({ client_id: d.cliSposta, office_id: d.milano, tipo: "Rinnovo" });
  });
  test("vede i clienti delle sue sedi (Torino e Asti), non quelli di Milano", async () => {
    const { data } = await d.collab.c.from("clients").select("id");
    const ids = (data ?? []).map((r) => r.id);
    assert.ok(ids.includes(d.cliTorino) && ids.includes(d.cliAsti));
    assert.ok(!ids.includes(d.cli));
    assert.ok(bloccato(await d.collab.c.from("client_notes").select("id").eq("client_id", d.cli)));
  });
  test("non si assegna da solo altre sedi", async () => {
    assert.ok(conErrore(await d.collab.c.from("profili_sedi").insert({ profile_id: d.collab.id, office_id: d.milano })));
    assert.ok(conErrore(await d.collab.c.rpc("cambia_sede_attiva", { sede: d.milano })));
    assert.ok(conErrore(await d.tor.c.rpc("cambia_sede_attiva", { sede: d.asti })));
    assert.ok(bloccato(await d.collab.c.from("clients").select("id").eq("id", d.cli)));
  });
  test("cambia la sede attiva solo tra le sue (consentito)", async () => {
    assert.ok(!conErrore(await d.collab.c.rpc("cambia_sede_attiva", { sede: d.asti })));
    const { data } = await admin.from("profiles").select("office_id").eq("id", d.collab.id).single();
    assert.equal(data.office_id, d.asti);
  });
  test("non sposta clienti da o verso sedi in cui non lavora", async () => {
    assert.ok(conErrore(await d.collab.c.rpc("sposta_cliente_sede", { cliente: d.cli, sede: d.asti })));
    assert.ok(conErrore(await d.collab.c.rpc("sposta_cliente_sede", { cliente: d.cliAsti, sede: d.milano })));
    assert.ok(conErrore(await d.tor.c.rpc("sposta_cliente_sede", { cliente: d.cliTorino, sede: d.milano })));
    const { data } = await admin.from("clients").select("office_id").eq("id", d.cli).single();
    assert.equal(data.office_id, d.milano);
  });
  test("la sede centrale sposta un cliente: pratiche e file seguono, la vecchia sede non li vede più", async () => {
    assert.ok(!conErrore(await d.adm.rpc("sposta_cliente_sede", { cliente: d.cliSposta, sede: d.asti })));
    const { data: pr } = await admin.from("cases").select("office_id").eq("client_id", d.cliSposta);
    assert.ok(pr.every((p) => p.office_id === d.asti));
    // Asti legge il file (percorso rimasto «Milano»), l'operatore di Milano no
    assert.ok(!(await d.collab.c.storage.from("documenti").download(d.fileSposta)).error);
    assert.ok((await d.op.c.storage.from("documenti").download(d.fileSposta)).error);
    assert.ok(bloccato(await d.op.c.from("clients").select("id").eq("id", d.cliSposta)));
  });
});
