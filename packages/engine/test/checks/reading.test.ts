/**
 * The reading-time check on film folders made here: a plan and no render, as a grey film has. What
 * matters most: text up too short fails, and a time that cannot be told never passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat, BeatFilm, FormatId } from "@framevise/spec";
import { checkReadingTime, READING_TIGHT_SHARE } from "../../src/checks/reading.ts";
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
  fps: BeatFilm["fps"] = 30,
): string {
  const dir = join(tmp.dir, `f${made++}`);
  const refs = beats.map((_, i) =>
    beatRef(`b${i + 1}`, 2, i ? undefined : { slice: [0, 2], at: 0 }),
  );
  const f: BeatFilm = film(refs, { formats, fps });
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
    assert.match(
      f?.message ?? "",
      /2 words.*0\.3 s.*0\.5 s.*signs do not count.*a closing line needs no longer/,
    );
    assert.doesNotMatch(f?.message ?? "", /\.py/);
  });

  test("passes one at the minimum", () => {
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 0.2, 1.3)] }])), [true]);
  });

  test("offers both ways out of a failure", () => {
    const [f] = check(folder(TWO, [{ text: [span("label", 0, 0.5)] }]));
    assert.match(
      f?.message ?? "",
      /in beats\/b1\/beat\.json, move `off` later, or say in `glance` why it need not be read/,
    );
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
    assert.match(
      found[1]?.message ?? "",
      /every text is marked `glance`.*1 is marked as seen, not read/,
    );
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
    assert.equal(b?.ok, false);
    assert.match(b?.message ?? "", /2 words/);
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
    assert.match(found[0]?.message ?? "", /without spaces.*by eye/);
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
          cues: { out: { t: 1.2, formats: { "9x16": { t: 0.8 } } } },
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

  test("calls a hold of 0.8 of the time tight, and fails one under it", () => {
    // 2 words need 1.10 s: 33 frames, and 0.8 of it is 26.4.
    const [tight] = check(folder(TWO, [{ text: [span("label", 0, 27 / 30)] }]));
    assert.equal(tight?.ok, true);
    assert.match(tight?.message ?? "", /^Tight: .*is up 0\.90 s.*needs 1\.10 s/);
    assert.equal(tight?.note, "tight: up 0.90 s of the 1.10 s it needs");
    assert.deepEqual(oks(folder(TWO, [{ text: [span("label", 0, 25 / 30)] }])), [false]);
    assert.equal(READING_TIGHT_SHARE, 0.8);
  });

  test("never calls an exact hold short for the rounding to frames", () => {
    const dir = folder(TWO, [{ text: [span("label", 0.2, 1.3)] }], ["16x9"], 24);
    const [f] = check(dir);
    assert.equal(f?.ok, true);
    assert.equal(f?.note, undefined);
  });

  test("splits words at dashes and slashes between letters", () => {
    const text = { l: { en: "one—two/three-four" } };
    const [f] = check(folder(text, [{ text: [span("l", 0, 0.8)] }]));
    assert.equal(f?.ok, false);
    assert.match(f?.message ?? "", /4 words/);
  });

  test("does not judge code or an address too long to be a word", () => {
    const text = {
      code: { en: 'coats.get("Ada").toString().padStart(40,"-")' },
      url: { en: "https://framevise.dev/docs/checks/reading-time?film=lighthouse#why" },
    };
    const found = check(folder(text, [{ text: [span("code", 0, 0.8), span("url", 0, 0.8)] }]));
    assert.deepEqual(
      found.map((f) => f.ok),
      [null, null],
    );
    assert.match(found[0]?.message ?? "", /too long.*`glance`.*by eye/);
  });

  test("counts a lone character of a script without spaces; Tibetan is not judged", () => {
    const text = { one: { en: "The 東 sign says east" }, bo: { bo: "བོད་སྐད་ཡིག་གཟུགས" } };
    const found = check(folder(text, [{ text: [span("one", 0, 2), span("bo", 0, 2)] }]));
    assert.deepEqual(
      found.map((f) => f.ok),
      [true, null],
    );
  });

  test("counts the glances in a report that also passes and fails", () => {
    const glance = { ...span("label", 0, 0.1), glance: "a flash" };
    const found = check(folder(TWO, [{ text: [glance, span("label", 0.5, 1.9)] }]));
    assert.match(found.at(-1)?.message ?? "", /^1 is marked as seen, not read$/);
  });

  const BROKEN = { c0: { mark: "beat:b1.cue:c0" }, c1: { mark: "beat:b1.cue:c1" } };
  const after_ = (cue: string) => ({
    id: "label",
    on: { t: 0 },
    off: { mark: `beat:b1.cue:${cue}` },
  });

  test("names only the broken cue a text follows, through a chain too", () => {
    const cues = { ...BROKEN, c2: { mark: "beat:b1.cue:c1" } };
    const [a, b] = check(folder(TWO, [{ cues, text: [after_("c0"), after_("c2")] }]));
    assert.match(a?.message ?? "", /b1\.cue:c0/);
    assert.doesNotMatch(a?.message ?? "", /c1|c2/);
    assert.match(b?.message ?? "", /b1\.cue:c2.*b1\.cue:c1/);
    assert.doesNotMatch(b?.message ?? "", /c0/);
  });

  test("keeps the report of many broken cues and texts small", () => {
    const names = Array.from({ length: 3000 }, (_, i) => `c${i}`);
    const cues = Object.fromEntries(names.map((c) => [c, { mark: `beat:b1.cue:${c}` }]));
    const r = checkReadingTime(readFilm(folder(TWO, [{ cues, text: names.map(after_) }])));
    assert.equal(r.findings.length, 2001);
    assert.match(r.findings.at(-1)?.message ?? "", /1000 more/);
    assert.equal(r.findings.at(-1)?.ok, null);
    assert.ok(JSON.stringify(r).length < 1_000_000);
  });

  test("keeps the report of one huge text shown many times small", () => {
    const text = { ["k".repeat(100_000)]: { en: "a ".repeat(100_000) } };
    const [id] = Object.keys(text) as [string];
    const shows = Array.from({ length: 3000 }, (_, i) => span(id, i / 1000, i / 1000 + 0.01));
    const apart = shows.map((s, i) => ({ ...s, on: { t: i }, off: { t: i + 0.5 } }));
    const beats = [{ text: apart }, ...Array.from({ length: 2 }, () => ({}))];
    const r = checkReadingTime(readFilm(folder(text, beats)));
    assert.ok(JSON.stringify(r).length < 1_000_000);
  });

  test("escapes control and direction characters everywhere in a finding", () => {
    const id = "l\u001b\u202e";
    const text = { [id]: { en: "Hi\u202e there" } };
    const entry = { ...span(id, 0, 1), glance: "\u001b[2J\nfine\u2066" };
    const found = check(folder(text, [{ text: [entry] }]));
    const said = found.flatMap((f) => [f.subject, f.message, f.note ?? ""]).join("");
    assert.doesNotMatch(said, /[\p{Cc}\p{Bidi_Control}]/u);
    assert.match(said, /\\u202e.*\\u001b/s);
  });

  test("fails a hold under 0.8 of the time, with a frame only for rounding", () => {
    // 1 word needs 0.80 s: 20 frames at 25 fps, and 0.8 of it is 16.
    const text = { l: { en: "Go" } };
    const at = (frames: number) =>
      check(folder(text, [{ text: [span("l", 0, frames / 25)] }], ["16x9"], 25))[0];
    assert.equal(at(15)?.ok, false);
    assert.equal(at(16)?.ok, true);
    assert.match(at(19)?.message ?? "", /^Tight: /);
    assert.doesNotMatch(at(20)?.message ?? "", /Tight/);
  });

  test("counts the tight texts in a line of their own", () => {
    const found = check(folder(TWO, [{ text: [span("label", 0, 0.9)] }]));
    assert.match(found.at(-1)?.message ?? "", /^1 is tight/);
  });

  test("splits words at dashes, slashes and ellipses between letters or digits", () => {
    for (const en of ["1—2—3", "one…two…three", "one...two...three"]) {
      const [f] = check(folder({ l: { en } }, [{ text: [span("l", 0, 1.9)] }]));
      assert.match(f?.message ?? "", /3 words/, en);
    }
  });

  test("counts a long word of letters by its length, one for each 12 begun", () => {
    const text = { l: { en: "Geschwindigkeitsbegrenzung" } };
    const [f] = check(folder(text, [{ text: [span("l", 0, 1.9)] }]));
    assert.equal(f?.ok, true);
    assert.match(f?.message ?? "", /3 words/);
    const url = { l: { en: "silentthreadstudio.com" } };
    assert.deepEqual(oks(folder(url, [{ text: [span("l", 0, 1.9)] }])), [null]);
  });

  test("reads a megabyte of signs or of small words once, into a bounded report", () => {
    const long = "k".repeat(100_000);
    const text = {
      dots: { en: `a${".".repeat(200_000)}a` },
      han: { en: `東${".".repeat(200_000)}a` },
      signs: { en: "-".repeat(200_000) },
      words: { en: "a ".repeat(100_000) },
      [long]: { en: "Hi" },
    };
    const shows = Object.keys(text).map((id) => span(id, 0, 1));
    const r = checkReadingTime(readFilm(folder(text, [{ text: shows }])));
    // Five texts, and the line that counts the tight one.
    assert.equal(r.findings.length, 6);
    assert.ok(JSON.stringify(r).length < 10_000);
  });

  test("clips every value of the film a line repeats", () => {
    const n = 50_000;
    const long = (c: string) => c.repeat(n);
    const lang = `en${"-abcdefgh".repeat(n / 10)}`;
    const id = long("t");
    const text = { [id]: { [lang]: long("w") }, none: {} };
    const dir = `beats/${`${"d".repeat(200)}/`.repeat(3)}`;
    const off = { mark: `beat:${long("b")}.cue:${long("c")}` };
    const folderOf = folder(text, [{ text: [] }]);
    const found = checkReadingTime({
      ...readFilm(folderOf),
      film: {
        ...readFilm(folderOf).film,
        id: long("f"),
        beats: [{ id: long("b"), dur: 3, dir }],
      } as BeatFilm,
      beats: {
        [long("b")]: {
          ...beat("b1", {}),
          text: [
            { ...span(id, 0, 0.1), glance: long("g") },
            span(id, 1, 1.1),
            span("none", 0, 1),
            { id, on: { t: 0 }, off },
          ],
        },
      },
    }).findings;
    assert.ok(found.length > 3);
    for (const f of found) {
      const said = f.subject + f.message + (f.note ?? "");
      assert.ok(said.length < 2000, `${said.length}: ${said.slice(0, 80)}`);
    }
  });

  test("counts the lines on texts with no words in the 2000 a format lists", () => {
    const ids = Array.from({ length: 2100 }, (_, i) => `k${i}`);
    const text = Object.fromEntries(ids.map((k) => [k, {}]));
    const found = check(folder(text, [{ text: ids.map((k) => span(k, 0, 1)) }]));
    assert.equal(found.length, 2001);
    assert.match(found.at(-1)?.message ?? "", /100 more/);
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

  test("gives a tight text's real share, under 0.8 where the frame's allowance let it pass", () => {
    const [f] = check(folder(TWO, [{ text: [span("label", 0, 26 / 30)] }]));
    assert.match(f?.message ?? "", /^Tight: .*held for 0\.78 of it/);
  });

  test("numbers two ids that print alike", () => {
    const [a, b] = ["x", "y"].map((mid) => `${"a".repeat(50)}${mid}${"b".repeat(50)}`) as [
      string,
      string,
    ];
    const text = { [a]: { en: "one" }, [b]: { en: "two" } };
    const found = check(folder(text, [{ text: [span(a, 0, 2), span(b, 0, 2)] }]));
    const [one, two] = found.map((f) => f.subject);
    assert.notEqual(one, two);
    assert.match(one ?? "", / #1 \(en\)$/);
    assert.match(two ?? "", / #2 \(en\)$/);
  });

  test("reads a film in 4:5", () => {
    const found = check(folder(TWO, [{ text: [span("label", 0, 0.5)] }], ["4x5"]));
    assert.deepEqual(
      found.map((f) => [f.format, f.ok]),
      [["4x5", false]],
    );
  });

  test("times a text for 4:5 and for 9:16 apart", () => {
    const cues = { out: { t: 1.5, formats: { "4x5": { t: 0.5 } } } };
    const off = { mark: "beat:b1.cue:out" };
    const text = [{ id: "label", on: { t: 0 }, off }];
    const found = check(folder(TWO, [{ cues, text }], ["9x16", "4x5"]));
    assert.deepEqual(
      found.map((f) => [f.format, f.ok]),
      [
        ["9x16", true],
        ["4x5", false],
      ],
    );
  });
});
