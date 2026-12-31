/**
 * A film made again after a change, by the real browser: which of its seconds are filmed, that the
 * others are the very pictures of before, and that nothing is felt where they meet. Skipped where
 * the browser is absent.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import {
  type Clip,
  clipJob,
  createScheduler,
  type PageFilmOutput,
  pageFilmRunner,
  type Spawn,
} from "../../../src/jobs/index.ts";
import { filmBorder, makePagesIn } from "../../../src/jobs/page-copy.ts";
import { openJournal } from "../../../src/journal/index.ts";
import { localExec, run } from "../../../src/media/exec.ts";
import { frames, probe } from "../../../src/media/measure.ts";
import { test } from "../../helpers/deadline.ts";
import { onEnd } from "../../helpers/limits.ts";
import { tempJournal } from "../../journal/adapters.ts";
import { ffmpeg, scratch } from "../../media/fixtures.ts";
import { IDLE, SPAWNS } from "../helpers.ts";
import { CHROME, onChip, onGpu, SIZE, VERSION } from "../page-engine/helpers.ts";

const tmp = scratch("fv-film-again-");
after(tmp.cleanup);

const LENGTH = 9;
const FPS = 60;

/** Two parts on one canvas, each a file of its own, and the ground both stand on. */
const FILES = {
  "film.html": `<!doctype html><meta charset="utf-8"><style>body { margin: 0 }</style>
<canvas id="c" width="${SIZE.w}" height="${SIZE.h}"></canvas>
<script src="shared.js"></script><script src="part-1.js"></script><script src="part-2.js"></script>
<script>
const g = c.getContext("2d");
window.ready = Promise.resolve();
window.draw = (t) => {
  ground(g, t);
  parts.find((p) => t < p.to).draw(g, t);
};
</script>`,
  "shared.js": `window.parts = [];
window.ground = (g, t) => {
  g.fillStyle = "#204060";
  g.fillRect(0, 0, 320, 240);
  g.fillStyle = "#c08030";
  g.fillRect(20 + t * 25, 150, 40, 40);
};`,
  "part-1.js": `parts.push({ to: 4.5, draw(g, t) {
  g.fillStyle = "#fff";
  g.fillRect(100, 40 + 20 * Math.sin(t * 3), 50, 50);
} });`,
  "part-2.js": `parts.push({ to: 99, draw(g, t) {
  g.fillStyle = "#e04040";
  g.fillRect(t > 6.5 && t < 7 ? 240 : 200, 40, 50, 50);
} });`,
};

/** A film folder of these files with a tone for its sound, and what makes its clip. */
async function filmed() {
  const dir = mkdtempSync(join(tmp.dir, "film-"));
  mkdirSync(join(dir, "home"));
  makePagesIn(join(dir, "home/work"));
  const film = join(dir, "film");
  mkdirSync(join(film, "film"), { recursive: true });
  const put = (name: string, text: string) => writeFileSync(join(film, "film", name), text);
  for (const [name, text] of Object.entries(FILES)) put(name, text);
  const tone = (hz: number) =>
    ffmpeg([
      ...["-f", "lavfi", "-i", `sine=f=${hz}:d=${LENGTH}:r=48000`, "-ac", "2"],
      join(film, "film/mix.wav"),
    ]);
  await tone(440);
  let browsers = 0;
  const plain = SPAWNS[0]?.spawn as Spawn;
  const spawn: Spawn = (argv, options) => {
    if (argv[0] === CHROME) browsers++;
    return plain(argv, options);
  };
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const scheduler = createScheduler({
    ...{ journal, runners: [pageFilmRunner({ log: () => {} })], machine: { memBudgetGb: 11 } },
    ...{ spawn, headroom: IDLE },
  });
  onEnd(async () => {
    await scheduler.close();
    journal.close();
    cleanup();
  });
  /** Makes the clip and tells what was filmed, with how many browsers of its own, and every picture of it. */
  const make = async (given: Partial<Clip> = {}) => {
    browsers = 0;
    const { kind, input } = await clipJob({
      ...{ film: filmBorder(film), runners: { page: VERSION }, page: "film/film.html", ...SIZE },
      ...{ fps: FPS, from: 0, to: LENGTH, path: "film/film.mp4" },
      ...{ sound: { path: "film/mix.wav", from: 0 }, ...given },
    });
    const { job, output } = await scheduler.submit({ film: "lio", kind, input }).done;
    assert.equal(job.status, "done", job.reason);
    const { again, unseen, notes } = output as PageFilmOutput;
    assert.deepEqual(notes, []);
    const file = join(film, "film/film.mp4");
    return { again, unseen, browsers, file, pictures: await digests(file) };
  };
  return { put, make, tone };
}

const lines = async (argv: string[]) => (await run(localExec, argv)).lines;

/** The digest of each decoded picture. */
const digests = async (file: string) =>
  (await lines(["ffmpeg", "-v", "error", "-i", file, "-map", "0:v", "-f", "framemd5", "-"]))
    .filter((line) => !line.startsWith("#"))
    .map((line) => line.split(",").at(-1)?.trim());

/** The pictures that are not the same in both. */
const others = (a: unknown[], b: unknown[]) => a.flatMap((one, i) => (one === b[i] ? [] : [i]));

/** The most any value of a picture differs between two films, of 255. */
async function apart(a: string, b: string, pictures: number[]): Promise<number> {
  const [one, two] = [await frames(a, pictures), await frames(b, pictures)];
  let most = 0;
  for (const picture of pictures) {
    const other = two.read(picture);
    for (const [i, value] of one.read(picture).entries()) {
      most = Math.max(most, Math.abs(value - (other[i] ?? 0)));
    }
  }
  one.close();
  two.close();
  return most;
}

test("a changed second is filmed again, the rest is the very film of before", onChip, (t) =>
  onGpu(t, async () => {
    const { put, make } = await filmed();
    const first = await make();
    assert.deepEqual([first.again, first.pictures.length], [undefined, LENGTH * FPS]);

    // Nothing in the page moves but one square, for half a second.
    put("part-2.js", FILES["part-2.js"].replace("240", "230"));
    const now = await make();
    assert.deepEqual(now.again, [{ from: 6, to: 8 }]);
    const changed = others(first.pictures, now.pictures);
    assert.ok(changed.length >= 29, `${changed.length}`);
    assert.ok((changed[0] ?? 0) >= 360 && (changed.at(-1) ?? 999) < 480, `${changed}`);

    // As a film made from nothing has it.
    const anew = await make({ anew: true });
    assert.deepEqual(anew.again, [{ from: 0, to: LENGTH }]);
    const unlike = others(now.pictures, anew.pictures);
    t.diagnostic(`${unlike.length} of ${now.pictures.length} pictures differ from those made anew`);
    if (unlike.length > 0) {
      const most = await apart(now.file, anew.file, unlike.slice(0, 20));
      assert.ok(most <= 3, `${most}`);
    }
  }),
);

test("a cut that moves by one picture is seen, and pieces meet with no pause", onChip, (t) =>
  onGpu(t, async () => {
    const { put, make } = await filmed();
    await make();
    put("part-1.js", FILES["part-1.js"].replace("4.5", String(4.5 + 1.5 / FPS)));
    const { again, file } = await make();
    assert.deepEqual(again, [{ from: 4, to: 6 }]);
    const times = (kind: "v" | "a") =>
      lines([
        ...["ffprobe", "-v", "error", "-select_streams", kind],
        ...["-show_entries", "frame=pts", "-of", "csv=p=0", file],
      ]).then((all) => all.map((line) => Number.parseInt(line, 10)));
    const steps = (all: number[]) => new Set(all.slice(1).map((at, i) => at - (all[i] ?? 0)));
    const [pictures, sound] = [await times("v"), await times("a")];
    assert.deepEqual([pictures.length, pictures[0], steps(pictures).size], [LENGTH * FPS, 0, 1]);
    assert.deepEqual([...steps(sound)], [1024]);
    const { duration, video } = await probe(file);
    assert.ok(Math.abs(duration - LENGTH) < 0.03, `${duration}`);
    assert.equal(video?.fps, FPS);
  }),
);

test("a new sound is put on the pictures of before, with no browser", onChip, (t) =>
  onGpu(t, async () => {
    const { make, tone } = await filmed();
    const first = await make();
    const heard = async (file: string) => {
      const said = await run(localExec, [
        ...["ffmpeg", "-v", "info", "-i", file, "-map", "0:a", "-c:a", "copy", "-f", "md5", "-"],
      ]);
      return said.lines.join();
    };
    const before = await heard(first.file);
    await tone(880);
    const now = await make();
    assert.deepEqual([now.again, now.browsers], [[], 0]);
    assert.deepEqual(now.pictures, first.pictures);
    assert.notEqual(await heard(now.file), before);
    // Other seconds of it, from inside a piece on: only what is no whole piece is filmed.
    const some = await make({ from: 1, to: 6 });
    assert.deepEqual(some.again, [{ from: 1, to: 2 }]);
    assert.deepEqual(some.pictures.slice(60), first.pictures.slice(120, 360));
  }),
);

test("what moves everything has everything filmed again", onChip, (t) =>
  onGpu(t, async () => {
    const { put, make } = await filmed();
    await make();
    put("shared.js", FILES["shared.js"].replace("20 + t", "28 + t"));
    assert.deepEqual((await make()).again, [{ from: 0, to: LENGTH }]);
    // A word nobody sees changes a file, and no picture; the next time nobody has to look.
    put("shared.js", `${FILES["shared.js"].replace("20 + t", "28 + t")} // moved`);
    const looked = await make();
    assert.deepEqual([looked.again, looked.unseen], [[], true]);
    const asked = await make();
    assert.deepEqual([asked.again, asked.unseen], [[], undefined]);
  }),
);
