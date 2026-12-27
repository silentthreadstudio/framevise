/**
 * An idea's sketch on the concept step: how it is rendered and recorded, what a submit says of one
 * that is missing, and which approvals a changed one touches. A stand-in for the HyperFrames CLI
 * draws each frame as the PNG kept beside the page.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type RenderResponse } from "@framevise/spec";
import { type Film, openFilms } from "../../src/api/films.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { runtimeSpawn } from "../../src/jobs/proc/index.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { probe } from "../../src/media/measure.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";

const FAKE = `
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
if (existsSync(join(import.meta.dirname, "fail"))) process.exit(1);
// What the page would say of its text, where a file beside the frame's picture names a font.
const font = join(args[1], flag("--composition") + ".png.font");
if (existsSync(font)) {
  const [family, there] = readFileSync(font, "utf8").split(":");
  const said = { named: [family], weight: "400", style: "normal", there: there === "there", exact: true, skipped: false, own: false, by: {} };
  const body = JSON.stringify({ answer: { blankOk: true, said: [said] } });
  await fetch(process.env.FRAMEVISE_FONT_PROXY + "/said", { method: "POST", body });
}
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  // The picture that a page holds for one second, where a file is named after that second.
  const second = Math.floor(Number(flag("--start")) + (k - 0.5) / Number(flag("--fps")));
  const held = join(args[1], flag("--composition") + "." + second + ".png");
  const still = join(args[1], flag("--composition") + ".png");
  copyFileSync(existsSync(held) ? held : still, join(flag("--output"), name));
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
/** The programs `doer` started. */
let ran: string[][];
let film: Film;
let grey: string;

const write = (path: string, text: string) => {
  const file = join(film.dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const SIZE = ` data-width="270" data-height="480"`;

const page = (id: string, seconds: number | undefined, note = "", size = SIZE) => {
  const length = seconds === undefined ? "" : ` data-duration="${seconds}"`;
  write(
    `sketches/${id}/9x16.html`,
    `<html><body><!-- ${note} --><div data-composition-id="main"${length}${size}></div></body></html>`,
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
  ran = [];
  doer = createWork({
    journal,
    log: () => {},
    spawn: (argv, options) => {
      ran.push([...argv]);
      return runtimeSpawn(argv, options);
    },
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
const submit = (ids: string[] = IDEAS) =>
  film.process.submit(
    "concept",
    ids.map(option).map((o) => ({ id: o.id, line: o.sentence })),
  );
const notes = async (ids?: string[]) => {
  const answer = await submit(ids);
  assert.ok(answer.ok, JSON.stringify(answer));
  return (answer.ok && answer.notes) || [];
};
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
    // Encoded from the frames of its own folder.
    const encoded = ran.filter((argv) => argv.includes("libx264"));
    const frames = ".fv/frames/.sketches/thread/9x16.noindex/frame_%06d.png";
    assert.deepEqual(
      encoded.map((argv) => argv.slice(0, 10).map((arg) => arg.replace(/^.*(?=\.fv\/)/, ""))),
      [["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-start_number", "0", "-i", frames]],
    );
    // The same page again keeps the time it took.
    await render("sketches/thread");
    assert.equal(record("thread").seconds, said.seconds);
  });

  /** The grey of each picture side by side on the strip, 0 to 255, read from its middle. */
  const greys = async (pictures: number) => {
    const raw = join(root, "strip.raw");
    await ffmpeg([
      ...["-i", join(film.dir, "sketches/thread/strip.png")],
      ...["-vf", `scale=${pictures * 9}:9:flags=neighbor`, "-frames:v", "1"],
      ...["-pix_fmt", "gray", "-f", "rawvideo", raw],
    ]);
    const row = readFileSync(raw).subarray(4 * pictures * 9);
    return Array.from({ length: pictures }, (_, i) => row[i * 9 + 4] as number);
  };

  test("a storyboard that holds a picture for each second shows each one on the strip", async () => {
    page("thread", 6);
    const held = [20, 60, 100, 140, 180, 220];
    for (const [second, level] of held.entries()) {
      const grey = `color=c=0x${level.toString(16).padStart(2, "0").repeat(3)}:s=270x480`;
      const file = join(film.dir, `sketches/thread/9x16.html.${second}.png`);
      await ffmpeg(["-f", "lavfi", "-i", grey, "-frames:v", "1", file]);
    }
    const response = await render("sketches/thread");
    assert.equal(response.status, "done", JSON.stringify(response));
    const seen = await greys(6);
    for (const [i, level] of held.entries()) {
      assert.ok(Math.abs((seen[i] as number) - level) < 8, `${i}: ${seen} against ${held}`);
    }
  });

  test("renders the shortest and the longest storyboard, a picture for each second", async () => {
    for (const seconds of [4, 8]) {
      await made("thread", seconds);
      const strip = await probe(join(film.dir, "sketches/thread/strip.png"));
      // Each picture is 270 x 480, with 8 px between two.
      assert.deepEqual([strip.video?.w, strip.video?.h], [seconds * 278 - 8, 480]);
    }
  });

  test("shows the last part of a second too", async () => {
    await made("thread", 4.5);
    const strip = await probe(join(film.dir, "sketches/thread/strip.png"));
    assert.equal(strip.video?.w, 5 * 278 - 8);
  });

  test("refuses a length outside 4 to 8 s, saying both, and records the failure", async () => {
    for (const [seconds, found] of [
      [3, /is 3 s long, and a sketch is 4 to 8 s/],
      [9, /is 9 s long, and a sketch is 4 to 8 s/],
      [3.9, /is 3\.9 s long/],
      [8.1, /is 8\.1 s long/],
      [undefined, /declares no length, and a sketch is 4 to 8 s/],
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

describe("a sketch's writes and a planted link", () => {
  /** A file outside the film, and what it must still hold. */
  const outside = () => {
    const file = join(root, "mine.txt");
    writeFileSync(file, "mine");
    return file;
  };
  const plant = (path: string, to: string) => {
    mkdirSync(dirname(join(film.dir, path)), { recursive: true });
    rmSync(join(film.dir, path), { recursive: true, force: true });
    symlinkSync(to, join(film.dir, path));
  };

  for (const path of [
    "sketches/thread/sketch.json.tmp",
    "sketches/thread/sketch.json",
    "sketches/thread/sketch.mp4",
    "sketches/thread/strip.png",
    "sketches/thread/strip.tmp.png",
    ".fv/frames/.sketches/thread/9x16.mp4",
    ".fv/sketches/r1/thread/sketch.json",
    ".fv/sketches/r1/thread/sketch.mp4",
  ]) {
    test(`at ${path} is never written through`, async () => {
      const mine = outside();
      page("thread", 5);
      plant(path, mine);
      await render("sketches/thread");
      assert.equal(readFileSync(mine, "utf8"), "mine");
    });
  }

  test("in the place of a round's folder leaves what it points at", async () => {
    const theirs = join(root, "theirs");
    mkdirSync(theirs);
    writeFileSync(join(theirs, "sketch.json"), "mine");
    plant(".fv/sketches/r1/thread", theirs);
    await made("thread");
    assert.deepEqual(readdirSync(theirs), ["sketch.json"]);
    assert.equal(readFileSync(join(theirs, "sketch.json"), "utf8"), "mine");
  });

  for (const name of ["sketch.json.tmp", "sketch.json"]) {
    test(`at ${name} is not written through by a submit either`, async () => {
      const mine = outside();
      plant(`sketches/thread/${name}`, mine);
      await notes();
      assert.equal(readFileSync(mine, "utf8"), "mine");
    });
  }
});

describe("a sketch linked outside the film", () => {
  for (const at of ["sketches/thread/9x16.html", "sketches/thread", "sketches"]) {
    test(`at ${at} is refused by name, and nothing is made of it`, async () => {
      page("thread", 5);
      const away = join(root, "outside");
      renameSync(join(film.dir, at), away);
      symlinkSync(away, join(film.dir, at));
      const tree = () => (at.endsWith(".html") ? [] : readdirSync(away, { recursive: true }));
      const before = tree();
      await assert.rejects(
        render("sketches/thread"),
        refusedWith(/sketches\/thread\/9x16\.html resolves outside the film folder/),
      );
      assert.deepEqual(tree(), before);
      assert.ok(!there(".fv/frames/.sketches"));
    });
  }
});

describe("after the owner sent the ideas back", () => {
  const round = async () => {
    await submit();
    film.process.openGate("concept");
    await film.process.decide(GATE, "changes", "again");
  };

  test("the command a note gives renders a renamed idea's sketch", async () => {
    await made("thread");
    await made("cards");
    await round();
    concept(["thread", "boats"]);
    const said = await notes(["thread", "boats"]);
    assert.equal(said.length, 1);
    assert.match(said[0] as string, /^idea boats has no sketch: .*render sketches\/boats, then/);
    await made("boats");
    assert.deepEqual(await notes(["thread", "boats"]), []);
    film.process.openGate("concept");
    await assert.rejects(render("sketches/boats"), RefusalError);
    await film.process.decide(GATE, "approve");
    await assert.rejects(render("sketches/boats"), RefusalError);
  });

  test("the new round's folder has a sketch carried over unchanged", async () => {
    await made("thread");
    await round();
    await submit();
    for (const name of ["9x16.html", "sketch.mp4", "strip.png", "sketch.json"]) {
      assert.ok(there(`.fv/sketches/r2/thread/${name}`), name);
    }
  });

  test("a second submit of the same round starts no new one", async () => {
    await submit();
    await made("thread");
    await submit();
    assert.ok(there(".fv/sketches/r1/thread/sketch.mp4"));
    assert.ok(!there(".fv/sketches/r2"));
  });
});

describe("a video that is not its page's", () => {
  test("is named with the command, marked, and still submitted", async () => {
    await made("thread");
    await made("cards");
    page("thread", 5, "other colours");
    assert.deepEqual(await notes(), [
      "idea thread has a sketch older than its page: run framevise render sketches/thread, " +
        "then framevise submit concept",
    ]);
    assert.equal(record("thread").stale, true);
    assert.equal(record("cards").stale, undefined);
    await render("sketches/thread");
    assert.deepEqual(await notes(), []);
    assert.equal(record("thread").stale, undefined);
  });

  test("beside a failed record is named too", async () => {
    await made("thread");
    await made("cards");
    write("sketches/thread/sketch.json", `{"status":"failed","format":"9x16"}`);
    const [said] = await notes();
    assert.equal(
      said,
      "idea thread has a sketch whose last render failed (the reason is in " +
        "sketches/thread/sketch.json, and rendering it again fails the same way until its page " +
        "is changed): change the page, then run framevise render sketches/thread, then " +
        "framevise submit concept",
    );
    assert.equal(record("thread").status, "failed");
  });

  test("an idea submitted with none is recorded as having none", async () => {
    await notes();
    assert.deepEqual(record("thread"), { status: "none", format: "9x16" });
  });
});

describe("a sketch's page", () => {
  test("of another size than the format is refused, naming both", async () => {
    page("thread", 5, "", ` data-width="480" data-height="270"`);
    assert.match(
      misses(await render("sketches/thread")),
      /9x16\.html is 480 x 270, and 9x16 is 270 x 480: set data-width and data-height/,
    );
    page("thread", 5, "", "");
    assert.match(
      misses(await render("sketches/thread")),
      /declares no size, and 9x16 is 270 x 480/,
    );
  });

  test("is read where an attribute of its root holds a >", async () => {
    page("thread", 5, "", ` data-note="a > b"${SIZE}`);
    write(
      "sketches/thread/9x16.html",
      `<html><head><script>"<p data-composition-id=x data-duration=99>"</script></head><body>` +
        `<div data-composition-id="main" data-label='1 > 0' data-duration="5"${SIZE}></div>`,
    );
    const response = await render("sketches/thread");
    assert.equal(response.status, "done", JSON.stringify(response));
  });
});

describe("what the owner was told of a sketch, while the gate waits", () => {
  /** Submits and opens the gate with one idea's sketch in the state a test begins from. */
  const waiting = async (before?: () => void) => {
    await made("thread");
    await made("cards");
    before?.();
    await submit();
    film.process.openGate("concept");
  };
  const stale = () => page("thread", 5, "other colours");
  const rewrite = (change: (r: Record<string, unknown>) => void) => {
    const r = record("thread") as unknown as Record<string, unknown>;
    change(r);
    write("sketches/thread/sketch.json", JSON.stringify(r));
  };
  const approve = () => film.process.decide(GATE, "approve", undefined, "thread");
  const failed = () => write("sketches/thread/sketch.json", `{"status":"failed","format":"9x16"}`);

  /** What the latest submission offers the gate of the first idea. */
  const toldAtTheGate = () =>
    journal.submissions(SLUG).findLast((s) => s.stage.id === "concept")?.stage.options?.[0]?.sketch;

  const cases: [string, (() => void) | undefined, () => void, string][] = [
    ["mark removed", stale, () => rewrite((r) => delete r.stale), "stale"],
    ["record deleted", stale, () => rmSync(join(film.dir, "sketches/thread/sketch.json")), "stale"],
    [
      "failed made done",
      failed,
      () => rewrite((r) => Object.assign(r, { status: "done" })),
      "failed",
    ],
    [
      "done made failed",
      undefined,
      () => rewrite((r) => Object.assign(r, { status: "failed" })),
      "fine",
    ],
    ["done made stale", undefined, () => rewrite((r) => Object.assign(r, { stale: true })), "fine"],
  ];
  for (const [name, before, change, told] of cases) {
    test(`${name}: refused, and the gate still tells what it did`, async () => {
      await waiting(before);
      change();
      await assert.rejects(async () => approve(), /what was told of the sketches changed since/);
      assert.equal(toldAtTheGate(), told);
    });
  }

  test("an untouched submission is approved, warnings and all", async () => {
    await waiting(stale);
    assert.equal(toldAtTheGate(), "stale");
    assert.equal((await approve()).status, "decided");
  });

  test("a film submitted before warnings were held is approved as before", async () => {
    await made("thread");
    await made("cards");
    const append = journal.appendApproval.bind(journal);
    journal.appendApproval = (slug, row) => {
      if (row.what !== "submitted") return append(slug, row);
      const { "what was told of the sketches": _, ...inputs } = row.inputs;
      return append(slug, { ...row, inputs });
    };
    await submit();
    film.process.openGate("concept");
    assert.equal((await approve()).status, "decided");
  });

  test("submitted again while the gate waits, no render is offered as if it could run", async () => {
    await waiting();
    stale();
    await assert.rejects(async () => approve(), /changed since/);
    const [said = ""] = await notes();
    assert.match(said, /^idea thread has a sketch older than its page: no render runs while /);
    assert.match(said, new RegExp(`framevise gate wait ${GATE}`));
    await assert.rejects(render("sketches/thread"), RefusalError);
  });
});

describe("a sketch's folder that cannot be read", () => {
  test("is never taken for unchanged", async () => {
    write("mine.txt", "x");
    mkdirSync(join(film.dir, "sketches/thread"), { recursive: true });
    linkSync(join(film.dir, "mine.txt"), join(film.dir, "sketches/thread/linked.txt"));
    await made("thread");
    await made("cards");
    const said = await notes();
    assert.match(said[0] ?? "", /^idea thread has a sketch older than its page/);
    assert.match(said[0] ?? "", /replace a hard link with a copy/);
  });
});

describe("a sketch that could not be looked at", () => {
  test("is told as older than its page, never as fine", async () => {
    await made("thread");
    await made("cards");
    page("thread", 5, "other colours");
    const folder = join(film.dir, "sketches/thread");
    chmodSync(folder, 0o555);
    try {
      const said = await notes();
      assert.match(said[0] ?? "", /^idea thread has a sketch that could not be looked at/);
    } finally {
      chmodSync(folder, 0o755);
    }
    const last = journal.submissions(SLUG).findLast((s) => s.stage.id === "concept");
    assert.equal(last?.stage.options?.[0]?.sketch, "stale");
    film.process.openGate("concept");
    assert.equal(
      (await film.process.decide(GATE, "approve", undefined, "thread")).status,
      "decided",
    );
  });
});

describe("a sketch and its fonts", () => {
  const draws = (font: string) => write("sketches/thread/9x16.html.png.font", font);
  const told = () =>
    journal.submissions(SLUG).findLast((s) => s.stage.id === "concept")?.stage.options?.[0]?.sketch;

  test("drawn in a stand-in is failed, never kept as done", async () => {
    await made("cards");
    page("thread", 5);
    draws("Nope Sans:missing");

    const response = await render("sketches/thread");

    // The agent gets the font and what to do about it.
    assert.match(misses(response), /Nope Sans is on neither this Mac nor in the film.*@font-face/);
    assert.equal(record("thread").status, "failed");
    assert.ok(!there("sketches/thread/sketch.mp4"));
    await notes();
    assert.equal(told(), "failed");
  });

  test("whose font is there ends as fine", async () => {
    await made("cards");
    page("thread", 5);
    draws("Nope Sans:there");

    const response = await render("sketches/thread");

    assert.equal(response.status, "done", JSON.stringify(response));
    assert.ok(there("sketches/thread/sketch.mp4"));
    await notes();
    assert.equal(told(), "fine");
  });
});
