/**
 * An idea's sketch on the concept step: how it is rendered and recorded, what a submit says of one
 * that is missing, and which approvals a changed one touches. A stand-in for the HyperFrames CLI
 * draws each frame as the PNG kept beside the page.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type RenderResponse } from "@framevise/spec";
import { type Film, openFilms } from "../../src/api/films.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { probe } from "../../src/media/measure.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";

const FAKE = `
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
if (existsSync(join(import.meta.dirname, "fail"))) process.exit(1);
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

const SLUG = "demo";
const GATE = `${SLUG}.concept`;
const tmp = scratch("fv-sketch-");
process.on("exit", tmp.cleanup);

let nth = 0;
let root: string;
let journal: Journal;
let doer: Work;
let film: Film;
let grey: string;

const write = (path: string, text: string) => {
  const file = join(film.dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const page = (id: string, seconds: number | undefined, note = "") => {
  const length = seconds === undefined ? "" : ` data-duration="${seconds}"`;
  write(
    `sketches/${id}/9x16.html`,
    `<html><body><!-- ${note} --><div data-composition-id="main"${length}></div></body></html>`,
  );
  write(`sketches/${id}/9x16.html.png`, "");
  writeFileSync(join(film.dir, `sketches/${id}/9x16.html.png`), readFileSync(grey));
};

const option = (id: string) => ({
  id,
  sentence: `the ${id} film`,
  feeling: "calm",
  tension: "t",
  carrier: "c",
  grammar: "g",
  music: "none",
  material: [],
  technique: "t",
  medium: "m",
  bar: "b",
  limits: "l",
  drivenBy: "none",
  critic: { by: "author", failed: [] },
});

const IDEAS = ["thread", "cards"];
const concept = (ids: string[] = IDEAS) =>
  write("concept.json", JSON.stringify({ options: ids.map(option) }));

beforeEach(async () => {
  root = join(tmp.dir, `case-${++nth}`);
  const dir = join(root, SLUG);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "fake.mjs"), FAKE);
  grey = join(root, "grey.png");
  await ffmpeg(["-f", "lavfi", "-i", "color=c=0x404040:s=270x480", "-frames:v", "1", grey]);
  const format = {
    w: 270,
    h: 480,
    safe: {
      title: { x: 0, y: 0, w: 270, h: 480 },
      action: { x: 0, y: 0, w: 270, h: 480 },
      captions: { x: 0, y: 0, w: 270, h: 480 },
    },
    floors: { textPx: 24, labelCapPx: 24 },
  };
  writeFileSync(
    join(dir, "film.json"),
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: SLUG,
      title: SLUG,
      fps: 30,
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: { "9x16": format },
      world: { seed: 0, tokens: {}, text: {} },
      composition: { roots: { "9x16": "index.html" }, windows: [{ id: "film", from: 0, to: 1 }] },
      sound: {
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
  journal = openJournal(join(root, "journal.db"));
  writeRegistry([{ dir, definition: stageGraph() }], join(root, "home"));
  film = openFilms({
    journal,
    registry: join(root, "home", "films.json"),
    onProjectionError: () => {},
    log: () => {},
  }).byDir(dir);
  const [research] = film.definition.stages;
  assert.ok(research);
  journal.appendStage(SLUG, research);
  journal.appendGate(SLUG, {
    gate_id: `${SLUG}.research`,
    stage: "research",
    status: "decided",
    decision: { verdict: "approve", at: "2026-12-21T10:00:00Z" },
  });
  write("concepts.md", "the ideas");
  concept();
  doer = createWork({
    journal,
    log: () => {},
    hyperframes: { cli: () => [process.execPath, join(root, "fake.mjs")] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  });
});
afterEach(async () => {
  await doer.close();
  journal.close();
});

const render = (target: string) => settled(() => doer.render(film, { film: film.dir, target }));
const submit = () =>
  film.process.submit(
    "concept",
    IDEAS.map((id) => option(id)).map((o) => ({ id: o.id, line: o.sentence })),
  );
const record = (id: string) =>
  JSON.parse(readFileSync(join(film.dir, `sketches/${id}/sketch.json`), "utf8"));
const there = (path: string) => existsSync(join(film.dir, path));

function misses(response: RenderResponse): string {
  assert.equal(response.status, "failed", JSON.stringify(response));
  return response.status === "failed" ? response.misses.map((m) => m.message).join("\n") : "";
}

async function made(id: string, seconds = 5) {
  page(id, seconds);
  const response = await render(`sketches/${id}`);
  assert.equal(response.status, "done", JSON.stringify(response));
  return response;
}

const refusedWith = (message: RegExp) => (e: unknown) =>
  e instanceof RefusalError && message.test(e.message);

describe("render sketches/<idea>", () => {
  test("makes a silent video, a strip and a record, and keeps them with the round", async () => {
    const response = await made("thread");
    assert.equal(response.status, "done");
    if (response.status !== "done") return;
    assert.deepEqual(
      response.outputs.map((o) => [o.path, o.frames]),
      [
        ["sketches/thread/sketch.mp4", 150],
        ["sketches/thread/strip.png", undefined],
      ],
    );
    const video = await probe(join(film.dir, "sketches/thread/sketch.mp4"));
    assert.deepEqual([video.video?.w, video.video?.h, video.video?.frames], [270, 480, 150]);
    const said = record("thread");
    assert.deepEqual([said.status, said.length, said.format], ["done", 5, "9x16"]);
    assert.ok(said.seconds > 0, "the time it took is recorded");
    for (const name of ["9x16.html", "sketch.mp4", "strip.png", "sketch.json"]) {
      assert.ok(there(`.fv/sketches/r1/thread/${name}`), name);
    }
    // The same page again keeps the time it took.
    await render("sketches/thread");
    assert.equal(record("thread").seconds, said.seconds);
  });

  test("refuses a length outside 5 to 8 s, saying both, and records the failure", async () => {
    for (const [seconds, found] of [
      [4.9, /is 4\.9 s long, and a sketch is 5 to 8 s/],
      [8.1, /is 8\.1 s long/],
      [undefined, /declares no length, and a sketch is 5 to 8 s/],
    ] as const) {
      page("thread", seconds);
      const why = misses(await render("sketches/thread"));
      assert.match(why, found);
      assert.equal(record("thread").status, "failed");
      assert.equal(record("thread").reason, why);
      assert.ok(!there("sketches/thread/sketch.mp4"));
    }
  });

  test("a render that fails takes the old video away and records why", async () => {
    await made("thread");
    writeFileSync(join(root, "fail"), "");
    page("thread", 6);
    const why = misses(await render("sketches/thread"));
    assert.match(why, /^sketch thread in 9x16: the render failed/);
    const said = record("thread");
    assert.deepEqual([said.status, said.reason], ["failed", why.slice(0, 500)]);
    assert.ok(!there("sketches/thread/sketch.mp4"));
  });

  test("is all the concept step renders, and no other step renders one", async () => {
    await assert.rejects(render("all"), refusedWith(/renders only sketches/));
    await assert.rejects(render("sketches/nothing"), refusedWith(/no file sketches\/nothing/));
    await made("thread");
    await made("cards");
    await submit();
    film.process.openGate("concept");
    await assert.rejects(render("sketches/thread"), RefusalError);
  });
});

describe("submit concept", () => {
  test("does not ask for a sketch, and names each idea that has none", async () => {
    const answer = await submit();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    if (!answer.ok) return;
    assert.equal(answer.notes?.length, 2);
    assert.equal(
      answer.notes?.[0],
      "idea thread has no sketch: write sketches/thread/9x16.html, run " +
        "framevise render sketches/thread, then framevise submit concept",
    );
    // What the note says can be run: the gate has not been opened.
    await made("thread");
    await made("cards");
    const again = await submit();
    assert.ok(again.ok && !("notes" in again), JSON.stringify(again));
  });
});

describe("a sketch and the approvals", () => {
  const approve = () => film.process.decide(GATE, "approve");

  for (const [what, change] of [
    ["changed", () => page("thread", 5, "changed")],
    ["removed", () => rmSync(join(film.dir, "sketches/thread"), { recursive: true })],
  ] as const) {
    test(`one ${what} while the concept's gate waits is not approved unseen`, async () => {
      await made("thread");
      await submit();
      film.process.openGate("concept");
      change();
      await assert.rejects(async () => approve(), refusedWith(/sketches\/.*changed since/));
    });

    test(`one ${what} after the approval reopens nothing, the concept included`, async () => {
      await made("thread");
      await submit();
      film.process.openGate("concept");
      await approve();
      const rests = () =>
        approvalInputs(journal, film, film.definition.stages, "script", new Map());
      const before = await rests();
      change();
      assert.deepEqual(await rests(), before);
      const answer = await film.process.submit("script");
      assert.equal(answer.ok, false, "the script lacks its own outputs and nothing else is said");
      assert.equal(journal.gates(SLUG).find((g) => g.gate_id === GATE)?.status, "decided");
    });
  }

  test("the first sketch made after a submit with none is not approved unseen", async () => {
    await submit();
    film.process.openGate("concept");
    page("thread", 5);
    await assert.rejects(async () => approve(), refusedWith(/sketches\/ changed since/));
  });

  test("concept.json changed at the same moment still reopens the concept", async () => {
    await made("thread");
    await submit();
    film.process.openGate("concept");
    await approve();
    page("thread", 5, "changed");
    concept(["thread"]);
    await assert.rejects(
      async () => film.process.submit("script"),
      refusedWith(/^concept\.json changed since .*concept was approved/),
    );
  });

  test("a redone concept keeps the sketch of the round before", async () => {
    await made("thread");
    await submit();
    film.process.openGate("concept");
    await film.process.decide(GATE, "changes", "again");
    const first = readFileSync(join(film.dir, ".fv/sketches/r1/thread/9x16.html"), "utf8");
    page("thread", 6, "second");
    await render("sketches/thread");
    assert.equal(readFileSync(join(film.dir, ".fv/sketches/r1/thread/9x16.html"), "utf8"), first);
    assert.ok(there(".fv/sketches/r2/thread/sketch.mp4"));
  });
});
