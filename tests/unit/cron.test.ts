import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { controllaCron } from "@/lib/cron";

const richiesta = (auth?: string) => new NextRequest("https://gestionale.test/api/cron/backup", { headers: auth ? { authorization: auth } : {} });

test("operazioni notturne: sul sito pubblicato serve la parola d'ordine", () => {
  const prima = { VERCEL: process.env.VERCEL, CRON_SECRET: process.env.CRON_SECRET };
  try {
    process.env.VERCEL = "1";
    delete process.env.CRON_SECRET;
    assert.equal(controllaCron(richiesta())?.status, 503); // senza CRON_SECRET: bloccate
    process.env.CRON_SECRET = "segreto-di-prova";
    assert.equal(controllaCron(richiesta())?.status, 401);
    assert.equal(controllaCron(richiesta("Bearer sbagliato"))?.status, 401);
    assert.equal(controllaCron(richiesta("Bearer segreto-di-prova")), null);
    delete process.env.VERCEL;
    delete process.env.CRON_SECRET;
    assert.equal(controllaCron(richiesta()), null); // in locale e nelle prove: libere
  } finally {
    for (const [k, v] of Object.entries(prima)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
