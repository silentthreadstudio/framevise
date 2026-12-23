/**
 * The reading-time check on film folders made here: a plan and no render, as a grey film has. What
 * matters most: text up too short fails, and a time that cannot be told never passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat, BeatFilm, FormatId } from "@framevise/spec";
import { checkReadingTime } from "../../src/checks/reading.ts";
import { runChecks } from "../../src/checks/run.ts";
import { readFilm } from "../../src/film/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-reading-");
after(tmp.cleanup);

function put(dir: string, path: string, value: unknown): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), JSON.stringify(value));
}

type Parts = Partial<Pick<Beat, "text" | "cues">>;

let made = 0;

/** A film of 2 s beats with these plans; its voice says one word, from 1 s to 1.5 s. */
function folder(
  text: Record<string, Record<string, string>>,
  beats: Parts[],
  formats: FormatId[] = ["16x9"],
): string {
  const dir = join(tmp.dir, `f${made++}`);
  const refs = beats.map((_, i) =>
    beatRef(`b${i + 1}`, 2, i ? undefined : { slice: [0, 2], at: 0 }),
  );
  const f: BeatFilm = film(refs, { formats });
  f.world.text = text;
  put(dir, "film.json", f);
  put(dir, "timeline/words.json", [{ id: "w1", text: "go", start: 1, end: 1.5 }]);
  beats.forEach((parts, i) => {
    const id = `b${i + 1}`;
    const roots = Object.fromEntries(formats.map((x) => [x, `beats/${id}/${x}.html`]));
    put(dir, `beats/${id}/beat.json`, { ...beat(id, parts), ...parts, roots });
  });
  return dir;
}

const span = (id: string, on: number, off: number) => ({ id, on: { t: on }, off: { t: off } });
const TWO = { label: { en: "First quarter" } };
const check = (dir: string) => checkReadingTime(readFilm(dir)).findings;
const oks = (dir: string) => check(dir).map((f) => f.ok);

describe("checkReadingTime", () => {
  test("fails a 0.18 s label, naming beat, text and the time it needs", () => {
    const [f, ...more] = check(folder(TWO, [{ text: [span("label", 0.5, 0.68)] }]));
    assert.equal(more.length, 0);
    assert.equal(f?.ok, false);
    assert.equal(f?.subject, "b1 label (en)");
    assert.match(f?.message ?? "", /beat b1.*"First quarter".*0\.17 s.*needs 1\.10 s/);
    assert.match(f?.message ?? "", /2 words.*0\.3 s.*0\.5 s.*readtime\.py/);
  });

  test("passes one at the minimum and fails one a frame short", () => {
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 0.2, 1.3)] }])), [true]);
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 0.2, 1.3 - 1 / 30)] }])), [false]);
  });

  test("offers both ways out of a failure", () => {
    const [f] = check(folder(TWO, [{ text: [span("label", 0, 0.5)] }]));
    assert.match(f?.message ?? "", /hold it longer.*`glance`/);
  });

  test("never fails a text marked glance, and lists its times and reason", () => {
    const glance = "passes as a rhythm";
    const dir = folder(TWO, [{ text: [{ ...span("label", 0.5, 0.9), glance }] }, {}]);
    const found = check(dir);
    assert.deepEqual(
      found.map((f) => f.ok),
      [true, true],
    );
    assert.equal(found[0]?.note, `not meant to be read: ${glance}`);
    assert.match(found[0]?.message ?? "", /0\.40 s from 0\.50 s.*would need 1\.10 s.*rhythm/);
    assert.match(found[1]?.message ?? "", /every text is marked `glance`/);
    assert.equal(checkReadingTime(readFilm(dir)).ok, true);
  });

  test("lists a glance in a language with no reading speed, not as unjudged", () => {
    const text = { ja: { ja: "こんにちは" } };
    const [f] = check(folder(text, [{ text: [{ ...span("ja", 0, 1), glance: "a sign" }] }]));
    assert.equal(f?.ok, true);
    assert.match(f?.message ?? "", /cannot be told.*a sign/);
  });

  test("reads a showing when any of the entries it joins is to be read", () => {
    const glance = { ...span("label", 0, 0.3), glance: "a flash" };
    const [f, ...rest] = check(folder(TWO, [{ text: [glance, span("label", 0.3, 0.6)] }]));
    assert.equal(rest.length, 0);
    assert.equal(f?.ok, false);
  });

  test("names the world.text keys no beat lists, five and then a count", () => {
    const keys = ["a", "b", "c", "d", "e", "f", "g"];
    const text = Object.fromEntries([...keys, "label"].map((k) => [k, { en: "word" }]));
    const found = check(folder(text, [{ text: [span("label", 0, 2)] }]));
    assert.deepEqual(
      found.map((f) => f.ok),
      [true, true],
    );
    assert.match(found[1]?.message ?? "", /"a", "b", "c", "d", "e" and 2 more/);
    assert.doesNotMatch(found[1]?.message ?? "", /"f"|"label"/);
  });

  test("counts words with a letter or a digit, so bare signs are not read", () => {
    const sum = { sum: { en: "90 + 111 = 201" }, url: { en: "framevise.dev/docs" } };
    const [a, b] = check(folder(sum, [{ text: [span("sum", 0, 1.4), span("url", 0, 0.8)] }]));
    assert.equal(a?.ok, true);
    assert.match(a?.message ?? "", /3 words/);
    assert.equal(b?.ok, true);
    assert.match(b?.message ?? "", /1 word /);
  });

  test("judges each language by its own words", () => {
    const text = { l: { en: "Stay here", es: "Quédate aquí un rato" } };
    const [en, es] = check(folder(text, [{ text: [span("l", 0, 1.2)] }]));
    assert.deepEqual([en?.ok, es?.ok], [true, false]);
    assert.match(es?.subject ?? "", /\(es\)/);
  });

  test("does not judge a language written without spaces, or a text with no words", () => {
    const text = { ja: { ja: "こんにちは世界" }, sign: { en: "→" }, none: {} };
    const found = check(
      folder(text, [{ text: [span("ja", 0, 1), span("sign", 0, 1), span("none", 0, 1)] }]),
    );
    assert.deepEqual(
      found.map((f) => f.ok),
      [null, null, null],
    );
    assert.match(found[0]?.message ?? "", /without spaces.*yourself/);
  });

  test("joins the showings of one text that touch, over a cut too, and no others", () => {
    const touching = folder(TWO, [
      { text: [span("label", 1.4, 2)] },
      { text: [span("label", 0, 0.6)] },
    ]);
    const [one, ...rest] = check(touching);
    assert.equal(rest.length, 0);
    assert.equal(one?.ok, true);
    assert.match(one?.message ?? "", /beats b1 and b2/);
    const apart = folder(TWO, [
      { text: [span("label", 0, 0.6)] },
      { text: [span("label", 0, 0.6)] },
    ]);
    assert.deepEqual(oks(apart), [false, false]);
  });

  test("lets a text run past its beat, but not past the film", () => {
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 1.5, 2.6)] }, {}])), [true]);
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 1.5, 2.6)] }])), [false]);
  });

  test("fails a text that goes before it comes", () => {
    const [f] = check(folder(TWO, [{ text: [span("label", 1, 1)] }]));
    assert.equal(f?.ok, false);
    assert.match(f?.message ?? "", /never up/);
  });

  test("times marks as the cue table does, per format", () => {
    const dir = folder(
      TWO,
      [
        {
          cues: { out: { t: 1.2, formats: { "9x16": { t: 0.9 } } } },
          text: [{ id: "label", on: { t: 0 }, off: { mark: "beat:b1.cue:out" } }],
        },
      ],
      ["16x9", "9x16"],
    );
    assert.deepEqual(
      check(dir).map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
    const voiced = { id: "label", on: { mark: "voice:w1.start" }, off: { mark: "voice:w1.end" } };
    const [f] = check(folder(TWO, [{ text: [voiced] }]));
    assert.match(f?.message ?? "", /up 0\.50 s/);
  });

  test("does not judge a text whose time cannot be told, and says what to do", () => {
    const loop = folder(TWO, [
      {
        cues: { a: { mark: "beat:b1.cue:a" } },
        text: [{ id: "label", on: { t: 0 }, off: { mark: "beat:b1.cue:a" } }],
      },
    ]);
    const [f] = check(loop);
    assert.equal(f?.ok, null);
    assert.match(f?.message ?? "", /cannot be told.*leads back to itself.*\{"t"/);
    assert.equal(checkReadingTime(readFilm(loop)).ok, false);
  });

  test("does not judge a film whose beats name no text", () => {
    const [f, ...rest] = check(folder(TWO, [{}]));
    assert.equal(rest.length, 0);
    assert.equal(f?.ok, null);
    assert.match(f?.message ?? "", /add `text`/);
  });

  test("runs as the reading-time kind, in the formats asked", async () => {
    const dir = folder(TWO, [{ text: [span("label", 0, 2)] }], ["16x9", "9x16"]);
    const [r] = await runChecks(readFilm(dir), ["reading-time"], { format: "9x16" });
    assert.equal(r?.kind, "reading-time");
    assert.deepEqual(
      r?.findings.map((f) => [f.format, f.ok]),
      [["9x16", true]],
    );
  });
});
