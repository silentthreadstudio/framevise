/**
 * How long a voice's take runs is measured before a film is read, never inside the read. A stand-in
 * ffprobe on PATH says how often it was asked, and never ends on a take that is held. What time a
 * measuring has left is read off a clock that the test moves.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, mock } from "node:test";
import { measureSounds } from "../../src/cues/index.ts";
import { measureTakes, readFilm } from "../../src/film/read.ts";
import { soundOf } from "../../src/media/sound.ts";
import { beat, beatRef, film, VOICE } from "../cues/film.ts";
import { test } from "../helpers/spawning.ts";

const root = mkdtempSync(join(tmpdir(), "fv-measure-"));
const asked = join(root, "asked");
const held = join(root, "held");
/** A time for a film's takes that no machine needs, so that only a clock moved by hand ends it. */
const LONG_MS = 40_000;
const PATH = process.env.PATH;
before(() => {
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "bin/ffprobe"),
    `#!/bin/sh
for a; do f=$a; done
echo "$f" >> "${asked}"
read -r kind < "$f"
while [ "$kind" = held ] && [ -e "${held}" ]; do sleep 0.02 > /dev/null 2>&1; done
[ "$kind" = bad ] && exit 1
echo '{"streams":[{"codec_type":"audio","duration":"4"}],"format":{}}'
`,
  );
  chmodSync(join(root, "bin/ffprobe"), 0o755);
  process.env.PATH = `${join(root, "bin")}${delimiter}${PATH}`;
});
after(() => {
  process.env.PATH = PATH;
  rmSync(root, { recursive: true, force: true });
});

const calls = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : []);
let made = 0;

/**
 * A film whose one beat plays `to` seconds of each voice; each take is what the stand-in is to do:
 * `ok`, `bad`, or `held`, which is `ok` once nothing holds it. Every take says 4 s and has bytes of
 * its own.
 */
function folder(takes: string[], to = 1): string {
  const n = made++;
  const dir = join(root, `film-${n}`);
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  const { timeline: _, ...spec } = film([beatRef("b1", 10)], { formats: ["16x9"] });
  const ids = takes.map((_take, i) => `v${i}`);
  const sources = ids.map((id) => ({ id, ...VOICE, take: `take-${id}`, words: "words.json" }));
  const plays = ids.map((source) => ({ source, segments: [{ from: 0, to, at: 0 }] }));
  writeFileSync(
    join(dir, "film.json"),
    JSON.stringify({
      ...spec,
      ...(takes.length > 0 ? { sources } : {}),
      beats: [{ ...beatRef("b1", 10), ...(takes.length > 0 ? { plays } : {}) }],
    }),
  );
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(beat("b1", {})));
  writeFileSync(join(dir, "words.json"), "[]");
  const rows = takes.map((take, i) => {
    writeFileSync(join(dir, `v${i}.wav`), `${take}\n${n} ${i}\n`);
    return JSON.stringify({
      id: `take-v${i}`,
      kind: "audio",
      files: [{ path: `v${i}.wav`, sha256: "0".repeat(64) }],
      tool: "test",
      capability: "voice",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-01-01T00:00:00Z" },
    });
  });
  writeFileSync(join(dir, "manifest.jsonl"), rows.map((r) => `${r}\n`).join(""));
  return dir;
}

const unmeasured = (dir: string) =>
  (readFilm(dir).unmeasured ?? []).map((u) => [u.source, u.why] as const);
const voice = (dir: string, i = 0) => join(realpathSync(dir), `v${i}.wav`);
const measure = (dir: string) => measureTakes(dir, LONG_MS);

/** Runs `fn` while the stand-in holds each take that says so, on a clock that only `pass` moves. */
async function holding(fn: (pass: (ms: number) => void) => Promise<void>): Promise<void> {
  writeFileSync(held, "");
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  // The time to read a take in is the computer's own, and no part of what is tested here.
  const signal = mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  try {
    await fn((ms) => mock.timers.setTime(Date.now() + ms));
  } finally {
    signal.mock.restore();
    mock.timers.reset();
    rmSync(held, { force: true });
  }
}

const notYet = /not been measured yet/;
const ranOut = /ran out/;
const noSound = /ffprobe reads no sound/;

describe("measuring a voice's take", () => {
  test("is never done by the read, which says the length is not measured yet", () => {
    const dir = folder(["ok"], 9);
    const before = calls().length;
    const [first] = unmeasured(dir);
    assert.match(first?.[1] ?? "", notYet);
    assert.equal(calls().length, before);
  });

  test("lets the read refuse a piece past the take, and asks once for one content", async () => {
    const dir = folder(["ok"], 9);
    const before = calls().length;
    await measure(dir);
    await measure(dir);
    assert.equal(calls().length, before + 1);
    assert.throws(() => readFilm(dir), /is not valid/);
  });

  test("keeps a failure, so a take that is no sound is asked once", async () => {
    const dir = folder(["bad"], 9);
    const before = calls().length;
    await measure(dir);
    await measure(dir);
    assert.equal(calls().length, before + 1);
    assert.match(unmeasured(dir)[0]?.[1] ?? "", noSound);
  });

  test("stops at the film's time, says so, and takes the rest up the next time", async () => {
    const dir = folder(["ok", "held", "ok"]);
    const files = [0, 1, 2].map((i) => voice(dir, i));
    // The first take has half the time, the second the other half, and the third finds none.
    await holding((pass) => measureSounds(files, () => pass(LONG_MS / 2), LONG_MS));
    const left = unmeasured(dir);
    assert.deepEqual(
      left.map(([source]) => source),
      ["v1", "v2"],
    );
    for (const [, why] of left) assert.match(why, ranOut);
    await measure(dir);
    assert.deepEqual(unmeasured(dir), []);
  });

  test("keeps as failed a take that had all the film's time and gave nothing", async () => {
    const dir = folder(["held"]);
    const before = calls().length;
    await holding(async () => {
      await measureTakes(dir, 1000);
      await measureTakes(dir, 1000);
    });
    assert.equal(calls().length, before + 1);
    assert.match(unmeasured(dir)[0]?.[1] ?? "", noSound);
  });

  test("does not keep as failed a take whose time went on reading it", async () => {
    const dir = folder(["held"]);
    await holding((pass) => measureSounds([voice(dir)], () => pass(500), 1000));
    assert.match(unmeasured(dir)[0]?.[1] ?? "", ranOut);
    await measure(dir);
    assert.deepEqual(unmeasured(dir), []);
  });

  test("gives a film that waits its turn all of its own time", async () => {
    const films = [folder(["ok"]), folder(["ok"])];
    await holding(async (pass) => {
      // Each takes more than half the time.
      const spend = () => pass(LONG_MS * 0.6);
      await Promise.all(films.map((dir) => measureSounds([voice(dir)], spend, LONG_MS)));
    });
    assert.deepEqual(films.flatMap(unmeasured), []);
  });

  test("opens no file of one film until the film before it is measured", async () => {
    const [first, second] = [voice(folder(["ok"])), voice(folder(["ok"]))];
    const order: string[] = [];
    const before = measureSounds([first], () => {}).then(() => order.push("first measured"));
    const after = measureSounds([second], () => order.push("second opened"));
    await Promise.all([before, after]);
    assert.deepEqual(order, ["first measured", "second opened"]);
  });

  test("is done by the mix, which then refuses a piece past the take", async () => {
    const dir = folder(["ok"], 9);
    await assert.rejects(soundOf(readFilm(dir), undefined, "16x9"), /is not valid/);
  });

  test("runs one at a time, and a film with nothing to measure never waits", async () => {
    const slow = folder(["held"]);
    const none = folder([]);
    const done = folder(["ok"]);
    await measure(done);
    writeFileSync(held, "");
    let over = false;
    const waiting = measure(slow).then(() => {
      over = true;
    });
    await measure(none);
    await measure(done);
    assert.equal(over, false);
    rmSync(held);
    await waiting;
  });
});
