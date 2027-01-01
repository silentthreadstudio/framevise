/** The `growing` job: what each scene shows, what is packed again, and that the whole has its length. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { DEFAULT_PAGE_VERSION } from "@framevise/spec";
import { GROWING, type GrowingInput, growingRunner, pieceName } from "../../src/jobs/growing.ts";
import { createScheduler } from "../../src/jobs/scheduler.ts";
import { openJournal } from "../../src/journal/index.ts";
import { frames, probe } from "../../src/media/index.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { onGpu, real } from "./page-engine/helpers.ts";

const tmp = scratch("fv-growing-");
after(tmp.cleanup);

const SIZE = { w: 180, h: 320, fps: 30, version: DEFAULT_PAGE_VERSION };
const PATH = `${GROWING}/film-a.mp4`;

/** A film folder, and how to run the job in it. */
function film(id: string, memBudgetGb = 4) {
  const dir = join(tmp.dir, id);
  mkdirSync(join(dir, "tried"), { recursive: true });
  const said: string[] = [];
  const grow = async (pieces: GrowingInput["pieces"], more: Partial<GrowingInput> = {}) => {
    const journal = openJournal(join(dir, "journal.db"));
    const runners = [growingRunner({ log: (line) => said.push(line) })];
    const scheduler = createScheduler({ journal, runners, machine: { memBudgetGb } });
    const input: GrowingInput = { dir, ...SIZE, pieces, path: PATH, ...more };
    const { job } = await scheduler.submit({ film: id, kind: "growing", input }).done;
    await scheduler.close();
    journal.close();
    assert.equal(job.status, "done", job.reason);
  };
  /** The colours at `places` of one picture of the film. */
  const at = async (frame: number, ...places: [x: number, y: number][]) => {
    const read = await frames(join(dir, PATH), [frame]);
    try {
      const all = read.read(frame);
      return places.map(([x, y]) => [
        ...all.subarray((y * read.w + x) * 3, (y * read.w + x + 1) * 3),
      ]);
    } finally {
      read.close();
    }
  };
  return { dir, grow, at, said };
}
const like = (seen: number[] | undefined, want: number[]) =>
  assert.ok(
    seen?.every((one, i) => Math.abs(one - (want[i] ?? -99)) <= 6),
    `${seen}, not ${want}`,
  );
const PAPER = [220, 220, 220];

test("a sketch stands whole on paper, a clip keeps to its pictures, and one is packed again", async () => {
  const { dir, grow, at } = film("mixed");
  // Wider than the film, slower, one picture short, and its colour changes in its second half.
  const clip = ["-f", "lavfi", "-i", "color=c=red:s=320x180:r=25:d=1"];
  const then = ["-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25:d=0.96"];
  const both = ["-filter_complex", "[0:v][1:v]concat=n=2"];
  await ffmpeg([...clip, ...then, ...both, join(dir, "tried/clip.mp4")]);
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=0x00ff00:s=100x100", "-frames:v", "1"],
    join(dir, "tried/one.png"),
  ]);
  writeFileSync(join(dir, "tried/broken.png"), "no picture");
  const pieces = [
    { id: "one", frames: 45, shows: { path: "tried/one.png" } },
    { id: "clip", frames: 60, shows: { path: "tried/clip.mp4", from: 0 } },
    { id: "late", frames: 30, shows: { path: "tried/clip.mp4", from: 1 } },
    { id: "broken", frames: 15, shows: { path: "tried/broken.png" } },
    { id: "none", frames: 7 },
  ];
  await grow(pieces);
  const { video, audio } = await probe(join(dir, PATH));
  assert.deepEqual([video?.w, video?.h, video?.fps, video?.frames], [180, 320, 30, 157]);
  assert.equal(audio, undefined);
  const middle: [number, number] = [90, 160];
  const [sketch, edge] = await at(44, middle, [90, 10]);
  like(sketch, [0, 255, 0]);
  like(edge, PAPER);
  const [first, bar] = await at(45 + 20, middle, [90, 10]);
  like(first, [255, 0, 0]);
  like(bar, [0, 0, 0]);
  like((await at(45 + 59, middle))[0], [0, 0, 255]);
  like((await at(105 + 2, middle))[0], [0, 0, 255]);
  like((await at(135, middle))[0], PAPER);
  like((await at(156, middle))[0], PAPER);

  // The next one packs the new piece and no other.
  const when = (id: string) => statSync(join(dir, GROWING, pieceName(id))).mtimeMs;
  const before = when("clip");
  rmSync(join(dir, "tried/clip.mp4"));
  const other = [
    { id: "two", frames: 45, shows: { path: "tried/broken.png" } },
    ...pieces.slice(1),
  ];
  await grow(other, { path: `${GROWING}/film-b.mp4` });
  assert.equal(when("clip"), before);
  assert.deepEqual(
    readdirSync(join(dir, GROWING)).filter((name) => name.startsWith(".")),
    [],
  );
});

test("a sketch that is an SVG is drawn", real, (t) =>
  onGpu(t, async () => {
    const { dir, grow, at, said } = film("svg");
    const svg = (color: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90"><rect width="90" height="90" fill="${color}"/></svg>`;
    writeFileSync(join(dir, "tried/1.svg"), svg("#00ff00"));
    writeFileSync(join(dir, "tried/2.svg"), svg("#0000ff"));
    await grow([
      { id: "1", frames: 10, shows: { path: "tried/1.svg" } },
      { id: "2", frames: 10, shows: { path: "tried/2.svg" } },
    ]);
    assert.deepEqual(said, []);
    const [first, edge] = await at(5, [90, 160], [90, 10]);
    like(first, [0, 255, 0]);
    like(edge, PAPER);
    like((await at(15, [90, 160]))[0], [0, 0, 255]);
  }),
);
