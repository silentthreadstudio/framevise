/** The cap reader on a film folder of its own making: what it answers, and what it refuses. */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { capsOf } from "../../src/film/caps.ts";

function folder(t: TestContext, filmJson?: string) {
  const root = mkdtempSync(join(tmpdir(), "fv-caps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const film = join(root, "film");
  mkdirSync(film);
  const file = join(film, "film.json");
  if (filmJson !== undefined) writeFileSync(file, filmJson);
  return { root, film, file };
}

const capped = (credits: string) => `{"id":"a","budget":{"credits":${credits}}}`;

describe("capsOf", () => {
  test("answers the caps as the file has them now, under any spelling", (t) => {
    const { film, file } = folder(t, capped('{"elevenlabs":100,"Eleven_Labs":2}'));
    assert.deepEqual(capsOf(film), { elevenlabs: 100, Eleven_Labs: 2 });
    writeFileSync(file, capped('{"elevenlabs":0}'));
    assert.deepEqual(capsOf(film), { elevenlabs: 0 });
  });

  test("answers no caps for a film that writes none", (t) => {
    for (const json of ['{"id":"a"}', '{"budget":{}}', '{"budget":{"note":"later"}}']) {
      assert.deepEqual(capsOf(folder(t, json).film), {}, json);
    }
  });

  const refused: [string, string | undefined, RegExp][] = [
    ["is missing", undefined, /no file film\.json/],
    ["is half written", '{"id":"a","budget":{"credits":{"elevenlabs":1', /film\.json is not JSON/],
    ["is empty", "", /film\.json is not JSON/],
    ["holds no object", "[]", /holds no film/],
    ["holds null", "null", /holds no film/],
    ["has a budget that is no record", '{"budget":5}', /^budget in film\.json is not valid/],
    ["has a misspelled credits", '{"budget":{"credit":{}}}', /^budget.* is not valid/],
    ["has caps that are a list", capped("[1]"), /^budget\.credits in film\.json is not valid/],
    ["has a cap below zero", capped('{"elevenlabs":-1}'), /^budget\.credits\.elevenlabs in/],
    ["has a cap in quotes", capped('{"elevenlabs":"100"}'), /^budget\.credits\.elevenlabs in/],
    ["has a cap of null", capped('{"elevenlabs":null}'), /^budget\.credits\.elevenlabs in/],
    ["has a cap past every number", capped('{"elevenlabs":1e999}'), /^budget\.credits\.eleven/],
  ];
  for (const [what, json, why] of refused) {
    test(`refuses a film.json that ${what}`, (t) => {
      assert.throws(() => capsOf(folder(t, json).film), { message: why });
    });
  }

  test("refuses a film.json that is a link out of the film", (t) => {
    const { root, film, file } = folder(t);
    const away = join(root, "away.json");
    writeFileSync(away, capped('{"elevenlabs":100}'));
    symlinkSync(away, file);
    assert.throws(() => capsOf(film), { message: /resolves outside the film folder/ });
  });

  test("refuses a film.json that may not be read", { skip: process.getuid?.() === 0 }, (t) => {
    const { film, file } = folder(t, capped('{"elevenlabs":100}'));
    chmodSync(file, 0o000);
    assert.throws(() => capsOf(film), { message: /film\.json/ });
  });

  test("refuses a folder that is not there", (t) => {
    const { root } = folder(t);
    assert.throws(() => capsOf(join(root, "gone")), { message: /no film folder/ });
  });
});
