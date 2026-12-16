import { test } from "node:test";
import assert from "node:assert/strict";
import { cognomeNelNome, tagDalNome } from "../../src/lib/whatsapp-tag";

test("tag dello studio nel nome del contatto", () => {
  assert.deepEqual(tagDalNome("2438ss /ABOELNAGA YAHIA MOHAMED ABOELNAGA/PROT SPEC"), ["2438ss"]);
  assert.deepEqual(tagDalNome("Rossi Mario 2770 SS"), ["2770ss"]);
  assert.deepEqual(tagDalNome("1520SS-ZAHRANI"), ["1520ss"]);
  assert.deepEqual(tagDalNome("Mario Rossi"), []);
  assert.deepEqual(tagDalNome("+39 327 971 4373"), []);
  assert.deepEqual(tagDalNome(null), []);
});

test("cognome del cliente nel nome del contatto", () => {
  assert.equal(cognomeNelNome("Aboelnaga", "2438ss /ABOELNAGA YAHIA/PROT SPEC"), true);
  assert.equal(cognomeNelNome("Ben Ali", "3333ss BEN ALI Karim"), true);
  assert.equal(cognomeNelNome("Ben Ali", "3333ss BENNA Sara"), false);
  assert.equal(cognomeNelNome("Hernández", "123ss hernandez"), true);
});
