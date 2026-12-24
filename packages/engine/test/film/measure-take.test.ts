/**
 * How long a voice's take runs is measured before a film is read, never inside the read. A stand-in
 * ffprobe on PATH says how often it was asked and takes as long as a test needs.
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
import { after, before, describe, test } from "node:test";
import { measureSounds } from "../../src/cues/index.ts";
import { measureTakes, readFilm } from "../../src/film/read.ts";
import { soundOf } from "../../src/media/sound.ts";
import { beat, beatRef, film, VOICE } from "../cues/film.ts";

const root = mkdtempSync(join(tmpdir(), "fv-measure-"));
const asked = join(root, "asked");
const PATH = process.env.PATH;
before(() => {
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "bin/ffprobe"),
    `#!/bin/sh
for a; do f=$a; done
echo "$f" >> "${asked}"
read -r kind wait < "$f"
sleep "$wait" > /dev/null 2>&1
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
 * A film whose one beat plays `to` seconds of each voice; each take is what the stand-in is to do,
 * `ok <seconds it takes>` or `bad <seconds>`. Every take says 4 s and has bytes of its own.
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
const notYet = /not been measured yet/;
const ranOut = /ran out/;
const noSound = /ffprobe reads no sound/;

describe("measuring a voice's take", () => {
  test("is never done by the read, which says the length is not measured yet", () => {
    const dir = folder(["ok 0"], 9);
    const before = calls().length;
    const [first] = unmeasured(dir);
    assert.match(first?.[1] ?? "", notYet);
    assert.equal(calls().length, before);
  });

  test("lets the read refuse a piece past the take, and asks once for one content", async () => {
    const dir = folder(["ok 0"], 9);
    const before = calls().length;
    await measureTakes(dir);
    await measureTakes(dir);
    assert.equal(calls().length, before + 1);
    assert.throws(() => readFilm(dir), /is not valid/);
  });

  test("keeps a failure, so a take that is no sound is asked once", async () => {
    const dir = folder(["bad 0"], 9);
    const before = calls().length;
    await measureTakes(dir);
    await measureTakes(dir);
    assert.equal(calls().length, before + 1);
    assert.match(unmeasured(dir)[0]?.[1] ?? "", noSound);
  });

  test("stops at the film's time, says so, and takes the rest up the next time", async () => {
    const dir = folder(["ok 0.5", "ok 0.5", "ok 0.5"]);
    await measureTakes(dir, 800);
    const left = unmeasured(dir);
    assert.deepEqual(
      left.map(([source]) => source),
      ["v1", "v2"],
    );
    for (const [, why] of left) assert.match(why, ranOut);
    await measureTakes(dir, 800);
    await measureTakes(dir, 800);
    assert.deepEqual(unmeasured(dir), []);
  });

  test("keeps as failed a take that had all the film's time and gave nothing", async () => {
    const dir = folder(["ok 2"]);
    const before = calls().length;
    await measureTakes(dir, 1000);
    await measureTakes(dir, 1000);
    assert.equal(calls().length, before + 1);
    assert.match(unmeasured(dir)[0]?.[1] ?? "", noSound);
  });

  test("does not keep as failed a take whose time went on reading it", async () => {
    const dir = folder(["ok 0.7"]);
    const file = join(realpathSync(dir), "v0.wav");
    const slow = () => {
      const until = Date.now() + 500;
      while (Date.now() < until);
    };
    await measureSounds([file], slow, 1000);
    assert.match(unmeasured(dir)[0]?.[1] ?? "", ranOut);
    await measureTakes(dir);
    assert.deepEqual(unmeasured(dir), []);
  });

  test("gives a film that waits its turn all of its own time", async () => {
    const first = folder(["ok 0.6"]);
    const second = folder(["ok 0.6"]);
    await Promise.all([measureTakes(first, 1000), measureTakes(second, 1000)]);
    assert.deepEqual([...unmeasured(first), ...unmeasured(second)], []);
  });

  test("opens no file of one film until the film before it is measured", async () => {
    const at = (dir: string) => join(realpathSync(dir), "v0.wav");
    const [first, second] = [at(folder(["ok 0"])), at(folder(["ok 0"]))];
    const order: string[] = [];
    const before = measureSounds([first], () => {}).then(() => order.push("first measured"));
    const after = measureSounds([second], () => order.push("second opened"));
    await Promise.all([before, after]);
    assert.deepEqual(order, ["first measured", "second opened"]);
  });

  test("is done by the mix, which then refuses a piece past the take", async () => {
    const dir = folder(["ok 0"], 9);
    await assert.rejects(soundOf(readFilm(dir), undefined, "16x9"), /is not valid/);
  });

  test("runs one at a time, and a film with nothing to measure never waits", async () => {
    const slow = folder(["ok 1"]);
    const none = folder([]);
    const done = folder(["ok 0"]);
    await measureTakes(done);
    let over = false;
    const waiting = measureTakes(slow).then(() => {
      over = true;
    });
    await measureTakes(none);
    await measureTakes(done);
    assert.equal(over, false);
    await waiting;
  });
});
