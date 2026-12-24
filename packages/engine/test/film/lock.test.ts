/**
 * The lock, cell by cell: after the grey film is approved, what a later submit lets change and what
 * it refuses by name. A new film on disk with two scenes; its videos are small files with a
 * journaled record, as `assemble` leaves.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { after, describe } from "node:test";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  DEFAULT_STAGES,
  type FilmLock,
  type Verdict,
} from "@framevise/spec";
import { buildCueFile } from "../../src/api/cues.ts";
import { openFilms } from "../../src/api/films.ts";
import { createPage } from "../../src/api/page.ts";
import { readSubmission } from "../../src/api/room/submission.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { differences, lockOf, moved, pageLines } from "../../src/film/lock.ts";
import { pictureOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { importedDefinition, stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { keepFrames } from "../helpers/frames.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-lock-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

type Json = Record<string, unknown>;
const SIZES = { "9x16": [64, 96], "16x9": [96, 64], "4x5": [64, 80] } as const;
type Format = keyof typeof SIZES;

function video(w: number, h: number): string {
  const file = join(tmp, `${w}x${h}.mp4`);
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=gray:s=${w}x${h}:r=25`],
    ...["-frames:v", "5", "-pix_fmt", "yuv420p", file],
  ]);
  return file;
}

const format = ([w, h]: readonly [number, number]) => {
  const box = { x: 0, y: 0, w, h };
  return { w, h, safe: { title: box, action: box, captions: box }, floors: floors(24) };
};
const floors = (px: number) => ({ textPx: px, labelCapPx: px });

let films = 0;

/** A film of scenes b1 and b2, at the step after `concept`, whose grey film is not yet sent. */
async function rig(
  definition: Json = stageGraph() as unknown as Json,
  /** Changes the film before anything of it is submitted. */
  prepare: (dir: string) => void = () => {},
) {
  const root = join(tmp, `rig-${++films}`);
  const dir = join(root, "demo");
  const home = join(root, "home");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const read = (path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));
  const change = (path: string, edit: (value: Json) => void) => {
    const value = read(path) as Json;
    edit(value);
    write(path, JSON.stringify(value));
  };
  write(
    "film.json",
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: "demo",
      title: "demo",
      fps: 25,
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: { "9x16": format(SIZES["9x16"]), "16x9": format(SIZES["16x9"]) },
      world: { seed: 0, tokens: { ink: "#101010" }, text: { hook: { en: "Hello" } } },
      beats: ["b1", "b2"].map((id) => ({ id, dur: 0.4, dir: `beats/${id}` })),
      sound: {
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
  const roots = (beat: string) => ({
    "9x16": `beats/${beat}/9x16.html`,
    "16x9": `beats/${beat}/16x9.html`,
  });
  for (const beat of ["b1", "b2"]) {
    const cues = beat === "b1" ? { land: { t: 0.2 } } : {};
    const json = { id: beat, triggers: {}, cues, sfx: [], roots: roots(beat) };
    write(`beats/${beat}/beat.json`, JSON.stringify(json));
    for (const page of Object.values(roots(beat))) write(page, "<html></html>");
    write(`beats/${beat}/move.js`, "// where each holder is\n");
    write(`beats/${beat}/look/grey.css`, "body { color: grey }");
  }
  write("idea.md", "a film");
  write("script.md", "One line.\n");
  prepare(dir);
  writeRegistry([{ dir, definition }], home);
  const journal = openJournal(join(root, "journal.db"));
  const stages = stageGraph().stages;
  let seq = 0;
  /** The owner's answer on a gate, journaled without a submission's hashes. */
  const answered = (step: string, verdict: Verdict = "approve") => {
    const gate = stages.find((s) => s.id === step)?.gate;
    if (!gate) return;
    const decision = { verdict, at: `2026-12-23T10:00:${String(++seq % 60).padStart(2, "0")}Z` };
    const row = { gate_id: `demo.${gate}`, stage: step };
    journal.appendGate("demo", { ...row, status: "decided", decision });
    journal.appendDecision("demo", row.gate_id, decision);
  };
  /** Each step before `step` not yet done, submitted and approved. */
  const through = (step: string) => {
    const ids = stages.map((s) => s.id);
    for (const stage of stages.slice(0, ids.indexOf(step))) {
      if (journal.submissions("demo").some((s) => s.stage.id === stage.id)) continue;
      journal.appendStage("demo", stage);
      answered(stage.id);
    }
  };
  const openedFilms = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: (e) => assert.fail(String(e)),
    log: (m) => assert.fail(m),
  });
  const film = openedFilms.byDir(dir);

  let jobs = 0;
  /** The videos of `place`, or of each beat, in every format the film has, made as it is now. */
  const made = async (place: "film/animatic" | "film/renders" | "beats") => {
    buildCueFile(dir);
    const spec = readFilm(dir).film;
    const formats = Object.keys(spec.formats) as Format[];
    for (const beat of place === "beats" ? ["b1", "b2"] : [undefined]) {
      for (const f of formats) {
        const path = beat ? `beats/${beat}/renders/${beat}-${f}.mp4` : `${place}/demo-${f}.mp4`;
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        copyFileSync(video(SIZES[f][0], SIZES[f][1]), join(dir, path));
        const picture = await pictureOf(journal, film, spec, f, beat, new Map());
        const sha256 = await fileDigest(join(dir, path));
        const files = [{ path, sha256, from: { picture, sound: "silent" } }];
        journal.appendJob("demo", {
          id: `j${++jobs}`,
          kind: "assemble",
          status: "done",
          made: files,
        });
      }
    }
  };
  /** A done render of each scene in every format, of the files as they are now. */
  const rendered = async () => {
    for (const beat of ["b1", "b2"]) await keepFrames(journal, film, beat);
  };
  /** What a submit of `step` says against it; empty when it was taken. */
  const submit = async (step: string): Promise<string> => {
    const answer = await film.process.submit(step);
    return answer.ok ? "" : answer.misses.map((m) => m.message).join("\n");
  };
  const decide = async (step: string, verdict: Verdict = "approve") => {
    const gate = stages.find((s) => s.id === step)?.gate as string;
    film.process.openGate(step);
    await film.process.decide(`demo.${gate}`, verdict);
  };
  /** The grey film sent and approved: the lock. */
  const greyFilm = async () => {
    through("script");
    await made("film/animatic");
    assert.equal(await submit("script"), "");
    await decide("script");
  };
  const kept = (step: string) =>
    journal.submissions("demo").findLast((s) => s.stage.id === step)?.stage;
  return {
    dir,
    journal,
    film,
    films: openedFilms,
    write,
    change,
    through,
    answered,
    made,
    rendered,
    submit,
    decide,
    greyFilm,
    kept,
  };
}

type Rig = Awaited<ReturnType<typeof rig>>;

/** The grey film approved and the film brought to the look, whose outputs are there. */
async function atLook() {
  const r = await rig();
  await r.greyFilm();
  r.write("stylesheet.md", "warm paper, one accent");
  return r;
}

/** As much of the two files as the changes below touch. */
interface FilmJson {
  title: string;
  formats: Record<string, ReturnType<typeof format>>;
  world: { seed: number; tokens: Record<string, string>; text: { hook: { en: string } } };
  beats: [{ id: string; dur: number }, { id: string; dur: number }];
  sound: { mix: { maxDbtp: number } };
  sources?: unknown[];
}
interface BeatJson {
  cues: Record<string, { t: number }>;
  sfx: unknown[];
  roots: Record<string, string>;
}
const film = (r: Rig, edit: (value: FilmJson) => void) =>
  r.change("film.json", (value) => edit(value as unknown as FilmJson));
const beat = (r: Rig, id: string, edit: (value: BeatJson) => void) =>
  r.change(`beats/${id}/beat.json`, (value) => edit(value as unknown as BeatJson));

/** Each change that moves nothing. */
const FREE: [name: string, change: (r: Rig) => void][] = [
  ["a changed file in look/", (r) => r.write("beats/b1/look/grey.css", "body { color: tan }")],
  ["a new file in look/", (r) => r.write("beats/b2/look/paper.svg", "<svg/>")],
  ["a colour", (r) => film(r, (f) => (f.world.tokens.ink = "#402010"))],
  [
    "a text floor",
    (r) => film(r, (f) => Object.assign(f.formats["9x16"] ?? {}, { floors: floors(30) })),
  ],
  ["the title", (r) => film(r, (f) => (f.title = "another name"))],
  ["the mix", (r) => film(r, (f) => (f.sound.mix.maxDbtp = -1))],
  [
    "an effect",
    (r) =>
      beat(r, "b1", (b) => {
        b.sfx = [
          { id: "tick", at: { t: 0.1 }, asset: "tick", gainDb: 0, kind: "action", what: "x" },
        ];
      }),
  ],
  ["a video in renders/", (r) => r.write("beats/b1/renders/draft.mp4", "bytes")],
  ["the scene's times.js", (r) => r.write("beats/b2/times.js", "window.TIMES = {};")],
  ["a .DS_Store", (r) => r.write("beats/b1/.DS_Store", "finder")],
  ["keys written in another order", (r) => film(r, (f) => (f.world = { ...f.world, seed: 0 }))],
];

/** Each change that moves something, and the words that name it. */
const MOVES: [name: string, said: RegExp, change: (r: Rig) => void][] = [
  [
    "a cue moved by one frame",
    /cue "land" of scene 1 is 1 frame later\./,
    (r) => beat(r, "b1", (b) => (b.cues.land = { t: 0.24 })),
  ],
  [
    "a scene 0.1 s longer",
    /scene 2 is 0\.1 s longer/,
    (r) => film(r, (f) => (f.beats[1].dur = 0.5)),
  ],
  [
    "a changed move.js",
    /beats\/b2\/move\.js changed/,
    (r) => r.write("beats/b2/move.js", "// moved\n"),
  ],
  [
    "a new movement file",
    /beats\/b1\/ease\.js is new/,
    (r) => r.write("beats/b1/ease.js", "export const ease = 1;"),
  ],
  [
    "a movement file taken away",
    /beats\/b1\/move\.js is gone/,
    (r) => rmSync(join(r.dir, "beats/b1/move.js")),
  ],
  [
    "a new format",
    /a new format 4x5/,
    (r) => {
      film(r, (f) => (f.formats["4x5"] = format(SIZES["4x5"])));
      for (const id of ["b1", "b2"]) {
        r.write(`beats/${id}/4x5.html`, "<html></html>");
        beat(r, id, (b) => (b.roots["4x5"] = `beats/${id}/4x5.html`));
      }
    },
  ],
  [
    "a changed word on screen",
    /the words on screen "hook" changed/,
    (r) => film(r, (f) => (f.world.text.hook.en = "Hallo")),
  ],
  [
    "a file whose cue table is equal",
    /beats\/b1\/beat\.json changed/,
    (r) => beat(r, "b1", (b) => (b.cues.land = { t: 0.201 })),
  ],
  [
    "scenes in another order",
    /the scenes are in another order/,
    (r) => film(r, (f) => f.beats.reverse()),
  ],
  [
    "a link to a changed file",
    /beats\/b1\/move\.js changed/,
    (r) => {
      r.write("shared.js", "// shared\n");
      rmSync(join(r.dir, "beats/b1/move.js"));
      symlinkSync(join(r.dir, "shared.js"), join(r.dir, "beats/b1/move.js"));
    },
  ],
];

const REFUSED = /^moved since the grey film: /m;
const WAY_OUT =
  /Put it back, or run framevise submit script for a new grey film, which the owner approves again\. Files and times are compared, not the picture$/m;

describe("at look and stills, what moves nothing passes", () => {
  for (const [name, change] of FREE) {
    test(name, async () => {
      const r = await atLook();
      change(r);
      assert.equal(await r.submit("look"), "");
      await r.decide("look");
      // The stills' own misses are not the lock's.
      assert.doesNotMatch(await r.submit("styleframes"), REFUSED);
    });
  }
});

describe("at look and stills, what moves is refused by name", () => {
  for (const [name, said, change] of MOVES) {
    test(name, async () => {
      const r = await atLook();
      change(r);
      const look = await r.submit("look");
      assert.match(look, REFUSED);
      assert.match(look, said);
      assert.match(look, WAY_OUT);
      assert.equal(r.kept("look"), undefined);
      r.through("styleframes");
      const stills = await r.submit("styleframes");
      assert.match(stills, said);
      assert.match(stills, WAY_OUT);
      // One instruction for one change: the stale times are not told beside it.
      assert.doesNotMatch(stills, /cues build/);
    });
  }

  test("the owner's notes at the look or the stills permit nothing", async () => {
    const r = await atLook();
    assert.equal(await r.submit("look"), "");
    r.answered("look", "changes");
    film(r, (f) => (f.beats[1].dur = 1.4));
    assert.match(await r.submit("look"), /scene 2 is 1 s longer/);
  });
});

describe("the way out: a new grey film", () => {
  test("a scene made one second longer is refused, then approved again as a grey film", async () => {
    const r = await atLook();
    film(r, (f) => (f.beats[1].dur = 1.4));
    assert.match(await r.submit("look"), /scene 2 is 1 s longer/);
    // Its times and videos are old: the step is open again, so they can be made.
    assert.match(await r.submit("script"), /run framevise cues build, then framevise render/);
    r.film.process.checkJob("assemble");
    await r.made("film/animatic");
    assert.equal(await r.submit("script"), "");
    await r.decide("script");
    assert.equal(await r.submit("look"), "");
  });

  test("named with nothing moved, the grey step costs no approval", async () => {
    const r = await atLook();
    r.write("beats/b1/look/grey.css", "body { color: tan }");
    await assert.rejects(
      async () => r.submit("script"),
      (e: unknown) => e instanceof RefusalError && /the current step is look/.test(e.message),
    );
    assert.equal(await r.submit("look"), "");
  });
});

describe("a source added or replaced brings the grey film back", () => {
  const source = { id: "screen", kind: "recording", tape: "assets/tape.json" };
  const sources: [name: string, before: (r: Rig) => void, change: (r: Rig) => void][] = [
    [
      "added",
      (r) => r.write("assets/tape.json", "one"),
      (r) => film(r, (f) => (f.sources = [source])),
    ],
    [
      "replaced",
      (r) => {
        r.write("assets/tape.json", "one");
        film(r, (f) => (f.sources = [source]));
      },
      (r) => r.write("assets/tape.json", "two"),
    ],
  ];
  for (const [name, before, change] of sources) {
    for (const step of ["look", "film"]) {
      test(`${name}, at ${step}, the owner's notes there or not`, async () => {
        const r = await rig();
        before(r);
        await r.greyFilm();
        r.through(step);
        r.answered(step, "changes");
        change(r);
        // A moved scene with it still gets the one instruction.
        film(r, (f) => (f.beats[1].dur = 1.4));
        await assert.rejects(
          async () => r.submit(step),
          (e: unknown) =>
            e instanceof RefusalError &&
            /(the source list|assets\/tape\.json).* changed since animatic was approved/.test(
              e.message,
            ) &&
            /run framevise submit script/.test(e.message) &&
            !/moved since/.test(e.message),
        );
      });
    }
  }
});

describe("from the hardest scene on", () => {
  async function atFilm() {
    const r = await rig();
    await r.greyFilm();
    r.through("film");
    await r.made("film/renders");
    return r;
  }

  test("what moves nothing passes", async () => {
    const r = await atFilm();
    r.write("beats/b1/look/grey.css", "body { color: tan }");
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    assert.equal(r.kept("film")?.lock?.since, undefined);
  });

  for (const step of ["beat", "build", "film"]) {
    test(`without the owner's notes, a moved scene is refused at ${step}`, async () => {
      const r = await rig();
      await r.greyFilm();
      r.through(step);
      film(r, (f) => (f.beats[1].dur = 0.8));
      const said = await r.submit(step);
      assert.match(said, /scene 2 is 0\.4 s longer/);
      assert.match(said, WAY_OUT);
    });
  }

  test("with his notes at that approval it passes, and the page lists it", async () => {
    const r = await atFilm();
    assert.equal(await r.submit("film"), "");
    await r.decide("film", "changes");
    film(r, (f) => (f.beats[1].dur = 0.8));
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    const kept = r.kept("film");
    assert.ok(kept);
    assert.deepEqual(kept.lock?.since, ["scene 2 is 0.4 s longer"]);
    const page = await readSubmission(r.dir, kept);
    assert.deepEqual(page.moved, ["scene 2 is 0.4 s longer"]);
  });

  test("what he approved there stays, still listed, and nothing more moves in silence", async () => {
    const r = await rig();
    await r.greyFilm();
    r.through("beat");
    await r.made("beats");
    assert.equal(await r.submit("beat"), "");
    await r.decide("beat", "changes");
    film(r, (f) => (f.beats[1].dur = 0.8));
    await r.made("beats");
    assert.equal(await r.submit("beat"), "");
    await r.decide("beat");
    // The build has no approval of its own: it takes what he saw at the hardest scene.
    await r.rendered();
    assert.equal(await r.submit("build"), "");
    r.through("film");
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    assert.deepEqual(r.kept("film")?.lock?.since, ["scene 2 is 0.4 s longer"]);
    await r.decide("film", "changes");
    // Notes at the film permit the next move at the film.
    film(r, (f) => (f.beats[1].dur = 1.2));
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    assert.deepEqual(r.kept("film")?.lock?.since, ["scene 2 is 0.8 s longer"]);
  });
});

describe("what is not judged", () => {
  const moving = (r: Rig) => film(r, (f) => (f.beats[1].dur = 1.4));

  test("a film in the old order, which takes the grey gate after its look", async () => {
    const today = stageGraph().stages;
    const old = DEFAULT_STAGES.map((id) => today.find((s) => s.id === id));
    const r = await rig({ mode: "film", stages: old });
    const ids = r.film.definition.stages.map((s) => s.id);
    assert.ok(ids.indexOf("look") < ids.indexOf("script"), "the old order is kept");
    for (const id of ids.slice(0, ids.indexOf("script"))) {
      const stage = r.film.definition.stages.find((s) => s.id === id);
      assert.ok(stage);
      r.journal.appendStage("demo", stage);
      r.answered(id);
    }
    await r.made("film/animatic");
    assert.equal(await r.submit("script"), "");
    assert.equal(r.kept("script")?.lock, undefined);
    await r.decide("script");
    moving(r);
    r.write("beats/b1/move.js", "// moved\n");
    await r.made("beats");
    assert.equal(await r.submit("beat"), "");
  });

  test("an imported film, the hash map's way", async () => {
    const r = await rig(importedDefinition() as unknown as Json);
    moving(r);
    for (const stage of r.film.definition.stages.slice(0, 2)) {
      assert.doesNotMatch(await r.submit(stage.id), REFUSED);
    }
    assert.ok(r.journal.submissions("demo").every((s) => s.stage.lock === undefined));
  });

  test("a grey film approved before a fingerprint was kept", async () => {
    const r = await rig();
    r.through("look");
    r.write("stylesheet.md", "warm paper");
    moving(r);
    assert.equal(await r.submit("look"), "");
  });
});

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const repage = (dir: string, id: string, folder: string) => {
  const file = `beats/${id}/beat.json`;
  const beat = JSON.parse(readFileSync(join(dir, file), "utf8")) as BeatJson;
  beat.roots = { "9x16": posix.join(folder, "9x16.html"), "16x9": posix.join(folder, "16x9.html") };
  for (const page of Object.values(beat.roots)) put(dir, page, "<html></html>");
  put(dir, file, JSON.stringify(beat));
};

/** b2's pages outside its folder, b1 with what the renderer serves from its own state. */
const elsewhere = (dir: string) => {
  repage(dir, "b2", "pages/b2");
  put(dir, "pages/b2/move.js", "// one");
  put(dir, "beats/b1/.hyperframes/prepared-assets/move.js", "// one");
  put(dir, "beats/b1/.hyperframes/requests/move.js", "// one");
};

describe("movement wherever a render is served it from", () => {
  async function approved(prepare: (dir: string) => void) {
    const r = await rig(stageGraph() as unknown as Json, prepare);
    await r.greyFilm();
    r.write("stylesheet.md", "warm paper");
    return r;
  }

  for (const path of [
    "pages/b2/move.js",
    "pages/b2/9x16.html",
    "beats/b1/.hyperframes/prepared-assets/move.js",
    "beats/b1/.hyperframes/requests/move.js",
  ]) {
    test(`${path} changed is named`, async () => {
      const r = await approved(elsewhere);
      r.write(path, "// moved");
      const said = await r.submit("look");
      assert.match(said, REFUSED);
      assert.ok(said.includes(`${path} changed`), said);
    });
  }

  test("a page beat.json puts in its scene's look/ is named", async () => {
    const r = await approved((dir) => repage(dir, "b1", "beats/b1/look"));
    r.write("beats/b1/look/9x16.html", "<html>moved</html>");
    assert.match(await r.submit("look"), /beats\/b1\/look\/9x16\.html changed/);
  });

  test("an honest change of a look still passes beside all of these", async () => {
    const r = await approved(elsewhere);
    r.write("beats/b1/look/grey.css", "body { color: tan }");
    r.write("beats/b2/look/paper.svg", "<svg/>");
    r.write("pages/b2/look/paper.svg", "<svg/>");
    r.write("beats/b1/.hyperframes/history.json", "{}");
    assert.equal(await r.submit("look"), "");
  });

  test("a page whose folder holds other scenes leaves their looks free", async () => {
    const r = await approved((dir) => repage(dir, "b2", "beats"));
    r.write("beats/b1/look/grey.css", "body { color: tan }");
    r.write("beats/b1/times.js", "// derived");
    assert.equal(await r.submit("look"), "");
  });

  test("a page at the film's top folder is refused at the grey film", async () => {
    const r = await rig(stageGraph() as unknown as Json, (dir) => repage(dir, "b2", "."));
    r.through("script");
    await r.made("film/animatic");
    assert.match(await r.submit("script"), /b2's page .*9x16\.html is at the film's top folder/);
  });
});

describe("what a refusal and the page say", () => {
  test("which field of a scene's entry changed, a title among them", async () => {
    const r = await atLook();
    film(r, (f) => Object.assign(f.beats[0], { title: "the opening" }));
    assert.match(await r.submit("look"), /scene 1's title in film\.json is new\./);
  });

  test("a new frame rate once", async () => {
    const r = await rig();
    const lock = lockOf({ dir: r.dir });
    film(r, (f) => Object.assign(f, { fps: 30 }));
    const said = moved(lock, { dir: r.dir }).filter((line) => /fps/.test(line));
    assert.deepEqual(said, ["the film runs at 30 fps, not 25"]);
  });

  test("one line for each scene, and how many it leaves out", async () => {
    const r = await rig();
    const lock = lockOf({ dir: r.dir });
    film(r, (f) => (f.beats[1].dur = 0.8));
    for (const name of ["a", "b", "c", "d", "e"]) r.write(`beats/b2/${name}.js`, "1");
    r.write("beats/b1/move.js", "// moved");
    assert.deepEqual(pageLines(lock, lockOf({ dir: r.dir })), [
      "scene 1's page or movement changed",
      "scene 2 is 0.4 s longer; scene 2's page or movement changed",
    ]);
    film(r, (f) => {
      const text = f.world.text as Record<string, { en: string }>;
      for (let i = 0; i < 30; i++) text[`w${i}`] = { en: "x" };
    });
    // The film's own lines all show; only a scene's line without movement gives way.
    const lines = pageLines(lock, lockOf({ dir: r.dir }));
    assert.equal(lines.length, 3);
    assert.equal(lines[0], '30 words on screen are new: "w0", "w1", "w2", "w3" and 26 more');
  });

  test("the browser's gate page lists what moved, names from the film escaped", async () => {
    const r = await rig();
    await r.greyFilm();
    r.through("film");
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    await r.decide("film", "changes");
    film(r, (f) => {
      const text = f.world.text as Record<string, { en: string }>;
      text["<img src=x onerror=1>"] = { en: "x" };
    });
    r.write("beats/b1/move.js", "// moved");
    await r.made("film/renders");
    assert.equal(await r.submit("film"), "");
    r.film.process.openGate("film");
    const page = createPage({
      journal: r.journal,
      films: r.films,
      token: "t",
      port: () => 80,
      maxBody: 1000,
    });
    const url = "http://127.0.0.1:80/gate/demo.film?token=t";
    const answer = await page(new Request(url, { headers: { host: "127.0.0.1:80" } }));
    const html = await answer.text();
    assert.match(html, /<strong>Moved since the grey film:<\/strong>/);
    assert.ok(html.includes("&#60;img src=x onerror=1&#62;"), "the word is listed");
    assert.ok(html.includes("<li>scene 1&#39;s page or movement changed</li>"), "in plain words");
    assert.ok(!html.includes("<img src=x"), "not as markup");
    assert.match(html, /not the picture/);
  });
});

describe("the owner's list speaks plainly; the refusal names the file", () => {
  /** What the owner reads and what the agent reads, for what `change` does to a film. */
  async function said(change: (r: Rig) => void, prepare?: (dir: string) => void) {
    const r = await rig(stageGraph() as unknown as Json, prepare);
    const lock = lockOf({ dir: r.dir });
    change(r);
    return {
      owner: pageLines(lock, lockOf({ dir: r.dir })),
      agent: moved(lock, { dir: r.dir }),
    };
  }

  test("a movement file is told after the length and before the cues, never cut", async () => {
    const { owner, agent } = await said((r) => {
      film(r, (f) => (f.beats[0].dur = 0.8));
      beat(r, "b1", (b) => {
        for (const name of ["a", "b", "c", "d"]) b.cues[name] = { t: 0.1 };
      });
      r.write("beats/b1/move.js", "// moved");
      r.write("beats/b1/9x16.html", "<html>moved</html>");
    });
    assert.deepEqual(owner, [
      "scene 1 is 0.4 s longer; scene 1's page or movement changed; " +
        'the moment "a" in scene 1 is new; the moment "b" in scene 1 is new; and 2 more',
    ]);
    for (const line of ["beats/b1/9x16.html changed", "beats/b1/move.js changed"]) {
      assert.ok(agent.includes(line), line);
    }
    assert.ok(!agent.some((line) => /page or movement/.test(line)));
  });

  test("a change its cues already tell is not told again as movement", async () => {
    const { owner } = await said((r) => beat(r, "b1", (b) => (b.cues.land = { t: 0.24 })));
    assert.deepEqual(owner, ['the moment "land" in scene 1 comes 0.04 s later']);
  });

  test("a key sound changed with a cue is not told as movement", async () => {
    const { owner } = await said(
      (r) =>
        beat(r, "b1", (b) => {
          b.cues.land = { t: 0.24 };
          Object.assign(b, { takeSounds: { key: { asset: "tick", gainDb: -6 } } });
        }),
      (dir) => {
        put(dir, "sound/tick.wav", "tick");
        const row = {
          id: "tick",
          kind: "audio",
          files: [{ path: "sound/tick.wav", sha256: "0".repeat(64) }],
          tool: "test",
          capability: "sfx",
          provider: "user",
          cost: { credits: 0 },
          licence: { id: "own", commercial: "yes" },
          made: { at: "2026-12-23T00:00:00Z" },
        };
        put(dir, "manifest.jsonl", `${JSON.stringify(row)}\n`);
      },
    );
    assert.deepEqual(owner, ['the moment "land" in scene 1 comes 0.04 s later']);
  });

  test("a scene's movement is not left out past the last line", async () => {
    const { owner } = await said((r) => {
      film(r, (f) => {
        const text = f.world.text as Record<string, { en: string }>;
        for (let i = 0; i < 30; i++) text[`w${i}`] = { en: "x" };
      });
      r.write("beats/b2/move.js", "// moved");
    });
    assert.equal(owner.length, 2);
    assert.equal(owner.at(-1), "scene 2's page or movement changed");
  });

  test("a file two scenes are served is told of each, and named once", async () => {
    const { owner, agent } = await said(
      (r) => r.write("shared/move.js", "// two"),
      (dir) => {
        put(dir, "shared/move.js", "// one");
        for (const id of ["b1", "b2"]) {
          symlinkSync("../../shared/move.js", join(dir, `beats/${id}/shared.js`));
        }
      },
    );
    assert.deepEqual(owner, [
      "scene 1's page or movement changed",
      "scene 2's page or movement changed",
    ]);
    assert.deepEqual(agent, ["beats/b1/shared.js changed", "beats/b2/shared.js changed"]);
  });

  const entry: [field: string, value: unknown, owner: string][] = [
    ["title", "the opening", "scene 1's title is new"],
    ["transitionIn", { kind: "cut" }, "the transition into scene 1 is new"],
    [
      "carries",
      [{ element: "dot", how: "it grows" }],
      "the list of what scene 1 hands to the next scene is new",
    ],
    ["techniques", [{ id: "one", why: "so" }], "the list of scene 1's techniques is new"],
    [
      "edges",
      { first: "free", last: "join" },
      "the setting for how scene 1 joins the scenes beside it is new",
    ],
  ];
  for (const [field, value, words] of entry) {
    test(`a scene's ${field} in film.json`, async () => {
      const { owner, agent } = await said((r) =>
        film(r, (f) => Object.assign(f.beats[0], { [field]: value })),
      );
      assert.deepEqual(owner, [words]);
      assert.deepEqual(agent, [`scene 1's ${field} in film.json is new`]);
    });
  }

  test("a scene moved to another folder", async () => {
    const { owner } = await said((r) => {
      renameSync(join(r.dir, "beats/b1"), join(r.dir, "beats/one"));
      film(r, (f) => Object.assign(f.beats[0], { dir: "beats/one" }));
      repage(r.dir, "one", "beats/one");
    });
    assert.match(owner.join(), /the folder named for scene 1 changed/);
    assert.doesNotMatch(owner.join(), /beats|\bdir\b|film\.json/);
  });

  test("the film's own fields", async () => {
    const { owner, agent } = await said((r) =>
      film(r, (f) => {
        f.world.seed = 9;
        Object.assign(f.world, { ext: { speed: 2 } });
        Object.assign(f.sound, { holds: [{ from: 0.1, to: 0.2 }] });
        Object.assign(f, { specVersion: 0, $schema: "film.v1.json" });
      }),
    );
    assert.deepEqual([...owner].sort(), [
      "the list of the film's silences is new",
      "the number behind the film's random choices changed",
      "the set of settings the film shares with its scenes is new",
      "the version of the film's file format changed",
    ]);
    for (const name of ["$schema", "world.seed", "world.ext", "sound.holds"]) {
      assert.ok(
        agent.some((line) => line.startsWith(`film.json's ${name} `)),
        name,
      );
    }
  });
});

describe("a scene kept in another scene's look/ is judged by its own folder", () => {
  const nested = (dir: string) => {
    renameSync(join(dir, "beats/b2"), join(dir, "beats/b1/look/b2"));
    const file = join(dir, "film.json");
    const json = JSON.parse(readFileSync(file, "utf8")) as FilmJson;
    Object.assign(json.beats[1], { dir: "beats/b1/look/b2" });
    writeFileSync(file, JSON.stringify(json));
    repage(dir, "b1/look/b2", "beats/b1/look/b2");
  };

  for (const path of ["beats/b1/look/b2/move.js", "beats/b1/look/b2/9x16.html"]) {
    test(`${path} changed is named, of scene 2 alone`, async () => {
      const r = await rig(stageGraph() as unknown as Json, nested);
      const lock = lockOf({ dir: r.dir });
      r.write(path, "// moved");
      assert.deepEqual(moved(lock, { dir: r.dir }), [`${path} changed`]);
      assert.deepEqual(pageLines(lock, lockOf({ dir: r.dir })), [
        "scene 2's page or movement changed",
      ]);
    });
  }

  test("both looks and its times stay free", async () => {
    const r = await rig(stageGraph() as unknown as Json, nested);
    const lock = lockOf({ dir: r.dir });
    r.write("beats/b1/look/grey.css", "body { color: tan }");
    r.write("beats/b1/look/b2/look/grey.css", "body { color: tan }");
    r.write("beats/b1/look/b2/times.js", "// derived");
    r.write("beats/b1/look/b2/renders/x.mp4", "x");
    assert.deepEqual(moved(lock, { dir: r.dir }), []);
  });
});

describe("a page in a folder a later step writes to", () => {
  const ids = stageGraph().stages.map((s) => s.id);
  /** What the steps after the grey film's expect as folders, the scenes' own aside. */
  const expected = stageGraph()
    .stages.slice(ids.indexOf("script") + 1)
    .flatMap((s) => s.expects)
    .filter((path) => path.endsWith("/") && path !== "beats/")
    .map((path) => path.split("/")[0] as string);
  const folders = [...new Set([...expected, "look", "decisions", "notes", "Styleframes"])];

  test("is refused at the grey film, with where to move it", async () => {
    const r = await rig(stageGraph() as unknown as Json, (dir) => repage(dir, "b2", "styleframes"));
    r.through("script");
    await r.made("film/animatic");
    assert.match(
      await r.submit("script"),
      /b2's page styleframes\/9x16\.html is in styleframes\/, which a later step writes to: move it into beats\/b2\/; fix it, then/,
    );
  });

  for (const folder of folders) {
    test(`${folder}/ is refused`, async () => {
      const r = await rig(stageGraph() as unknown as Json, (dir) =>
        repage(dir, "b2", `${folder}/b2`),
      );
      assert.throws(() => lockOf({ dir: r.dir }), /which a later step writes to/);
    });
  }

  test("a link to such a folder is refused too", async () => {
    const r = await rig(stageGraph() as unknown as Json, (dir) => {
      repage(dir, "b2", "styleframes/b2");
      symlinkSync("styleframes/b2", join(dir, "pages"));
      repage(dir, "b2", "pages");
    });
    assert.throws(() => lockOf({ dir: r.dir }), /is in styleframes\//);
  });

  test("a scene's whole folder there is refused", async () => {
    const r = await rig(stageGraph() as unknown as Json, (dir) => {
      mkdirSync(join(dir, "critique"));
      renameSync(join(dir, "beats/b2"), join(dir, "critique/b2"));
      const file = join(dir, "film.json");
      const json = JSON.parse(readFileSync(file, "utf8")) as FilmJson;
      Object.assign(json.beats[1], { dir: "critique/b2" });
      writeFileSync(file, JSON.stringify(json));
      put(
        dir,
        "critique/b2/beat.json",
        readFileSync(join(dir, "critique/b2/beat.json"), "utf8").replaceAll(
          "beats/b2",
          "critique/b2",
        ),
      );
    });
    assert.throws(() => lockOf({ dir: r.dir }), /b2's folder critique\/b2 is in critique\//);
  });
});

describe("a film written to all through a submit", () => {
  test("is told to run it again, with nothing to fix", async () => {
    const r = await rig();
    await r.greyFilm();
    r.write("stylesheet.md", "warm paper");
    const clip = openSync(join(r.dir, "beats/b1/clip.mp4"), "w");
    ftruncateSync(clip, 256 * 2 ** 20);
    closeSync(clip);
    let n = 0;
    const writing = setInterval(() => r.write(`beats/b1/${++n}.js`, "1"), 2);
    let said: string;
    try {
      said = await r.submit("look");
    } finally {
      clearInterval(writing);
    }
    assert.equal(
      said,
      "the film kept changing while it was read; once nothing writes to it, run framevise submit look",
    );
  });
});

describe("a large file in a scene's folder", () => {
  test("is hashed while the engine goes on", async () => {
    const r = await rig();
    await r.greyFilm();
    r.write("stylesheet.md", "warm paper");
    const clip = openSync(join(r.dir, "beats/b1/look/clip.mp4"), "w");
    ftruncateSync(clip, 2 ** 20);
    closeSync(clip);
    const own = openSync(join(r.dir, "beats/b1/clip.mp4"), "w");
    ftruncateSync(own, 512 * 2 ** 20);
    closeSync(own);
    let last = performance.now();
    let longest = 0;
    const beat = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    };
    const ticks = setInterval(beat, 5);
    const began = performance.now();
    try {
      assert.match(await r.submit("look"), /beats\/b1\/clip\.mp4 is new/);
      beat();
    } finally {
      clearInterval(ticks);
    }
    const whole = performance.now() - began;
    // Hashed in one go, the longest silence is the whole submit.
    assert.ok(longest < whole / 2, `held ${Math.round(longest)} of ${Math.round(whole)} ms`);
  });

  test("changed between the hash and the submit is not judged", async () => {
    const r = await rig();
    assert.throws(() => lockOf({ dir: r.dir }, new Map()), /kept changing/);
  });
});

/** Scenes b3 to b<n>, each a copy of b2's kind. */
const scenes = (n: number) => (dir: string) => {
  const ids = Array.from({ length: n - 2 }, (_, i) => `b${i + 3}`);
  for (const id of ids) {
    put(dir, `beats/${id}/move.js`, "// one");
    put(dir, `beats/${id}/beat.json`, JSON.stringify({ id, triggers: {}, cues: {}, sfx: [] }));
    repage(dir, id, `beats/${id}`);
  }
  const file = join(dir, "film.json");
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.beats.push(...ids.map((id) => ({ id, dur: 0.4, dir: `beats/${id}` })));
  writeFileSync(file, JSON.stringify(json));
};

/** A film and its fingerprint, and what the owner and the agent read after `change`. */
async function since(change: (r: Rig) => void, prepare?: (dir: string) => void) {
  const r = await rig(stageGraph() as unknown as Json, prepare);
  const lock = lockOf({ dir: r.dir });
  change(r);
  const now = lockOf({ dir: r.dir });
  return { lock, now, owner: pageLines(lock, now), agent: moved(lock, { dir: r.dir }) };
}

describe("a long list", () => {
  const move = (r: Rig, ids: number[]) => {
    for (const n of ids) r.write(`beats/b${n}/move.js`, "// two");
  };
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  test("keeps the film's own lines and joins the scenes that only moved", async () => {
    const { owner, agent } = await since((r) => {
      move(r, upTo(24));
      r.change("film.json", (value) => {
        const f = value as unknown as FilmJson & { fps: number };
        f.fps = 30;
        Object.assign(f.formats["9x16"]?.safe ?? {}, { decorationBelowY: 10 });
        f.world.text.hook.en = "Hallo";
        f.beats.pop();
        const added = { id: "new", dur: 0.4, dir: "beats/new" };
        (f.beats as unknown[]).push(added);
      });
      put(r.dir, "beats/new/beat.json", '{"id":"new","triggers":{},"cues":{},"sfx":[]}');
      repage(r.dir, "new", "beats/new");
    }, scenes(25));
    assert.deepEqual(owner, [
      "the film runs at 30 fps, not 25",
      "the size or safe zones of format 9x16 changed",
      'the words on screen "hook" changed',
      'scene "b25" was taken out',
      "the page or movement of scenes 1 to 24 changed",
      'scene 25 ("new") is new',
    ]);
    assert.ok(agent.includes("beats/b24/move.js changed"), "the refusal names each file");
  });

  /** A film of `n` scenes with `words` more words on screen. */
  const worded = (n: number, words: number) => (dir: string) => {
    scenes(n)(dir);
    const file = join(dir, "film.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    for (let i = 0; i < words; i++) json.world.text[`w${i}`] = { en: "x" };
    writeFileSync(file, JSON.stringify(json));
  };

  test("joins around a scene with more to tell, which keeps its own line", async () => {
    const { owner } = await since(
      (r) => {
        move(r, [1, 2, 3, 5, 6, ...upTo(24).slice(7)]);
        film(r, (f) => {
          f.beats[1].dur = 0.8;
          const text = f.world.text as Record<string, { en: string }>;
          for (let i = 0; i < 13; i++) text[`w${i}`] = { en: "y" };
        });
        for (let n = 4; n <= 24; n += 3) {
          r.change("film.json", (value) => {
            const all = value.beats as { dur: number }[];
            (all[n - 1] as { dur: number }).dur = 0.8;
          });
        }
      },
      worded(24, 13),
    );
    const plain = owner.find((l) => l.startsWith("the page or movement of"));
    assert.equal(
      plain,
      "the page or movement of scenes 1, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18, 20, 21, 23 and 24 changed",
    );
    assert.ok(owner.includes("scene 2 is 0.4 s longer; scene 2's page or movement changed"));
    // 13 changed words, the joined line and 6 scenes with more: scenes 4 and 7 moved nothing.
    assert.equal(owner.at(-1), "and 2 more", "a scene without movement gives way");
    assert.equal(owner.length, 21);
  });

  test("a list short enough names each scene", async () => {
    const { owner } = await since((r) => move(r, upTo(20)), scenes(20));
    assert.equal(owner.length, 20);
    assert.equal(owner[0], "scene 1's page or movement changed");
  });
});

describe("a note and a camera are not told as movement or size", () => {
  const noted = (dir: string) => {
    const file = join(dir, "beats/b1/beat.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.text = [{ id: "hook", on: { t: 0 }, off: { t: 0.3 }, glance: "a far sign" }];
    writeFileSync(file, JSON.stringify(json));
  };
  const edit = (r: Rig, change: (beat: Json & { text: Json[] }) => void) =>
    r.change("beats/b1/beat.json", (b) => change(b as Json & { text: Json[] }));
  const NOTE = "scene 1's notes on what is seen and not read changed";

  const notes: [name: string, change: (beat: Json & { text: Json[] }) => void][] = [
    ["a changed note", (b) => Object.assign(b.text[0] as Json, { glance: "a sign far off" })],
    ["a note taken off", (b) => delete (b.text[0] as Json).glance],
    [
      "a new area of small text",
      (b) => (b.glanceAreas = [{ box: { "9x16": { x: 0, y: 0, w: 9, h: 9 } }, glance: "code" }]),
    ],
  ];
  for (const [name, change] of notes) {
    test(name, async () => {
      const { owner, agent } = await since((r) => edit(r, change), noted);
      assert.deepEqual(owner, [NOTE]);
      assert.deepEqual(agent, ["beats/b1/beat.json changed"]);
    });
  }

  test("a note beside a moved moment is still told", async () => {
    const { owner } = await since((r) => {
      edit(r, (b) => Object.assign(b.text[0] as Json, { glance: "another" }));
      beat(r, "b1", (b) => (b.cues.land = { t: 0.24 }));
    }, noted);
    assert.deepEqual(owner, [`the moment "land" in scene 1 comes 0.04 s later; ${NOTE}`]);
  });

  test("a text shown at another time is movement", async () => {
    const { owner } = await since(
      (r) => edit(r, (b) => Object.assign(b.text[0] as Json, { off: { t: 0.2 } })),
      noted,
    );
    assert.deepEqual(owner, ["scene 1's page or movement changed"]);
  });

  const camera = (r: Rig, size: boolean) =>
    film(r, (f) => {
      const wide = f.formats["9x16"] as unknown as Json & { safe: Json };
      wide.camera = { minScale: 0.5 };
      if (size) wide.safe.decorationBelowY = 10;
    });
  const CAMERA = "the camera's limit in format 9x16 changed";
  const SIZE = "the size or safe zones of format 9x16 changed";

  test("a camera alone, and a camera with the zones", async () => {
    const alone = await since((r) => camera(r, false));
    assert.deepEqual(alone.owner, [CAMERA]);
    assert.deepEqual(alone.agent, [SIZE]);
    const both = await since((r) => camera(r, true));
    assert.deepEqual(both.owner, [SIZE, CAMERA]);
    assert.deepEqual(both.agent, [SIZE]);
  });

  test("a fingerprint kept before they were told apart says neither wrongly", async () => {
    const { lock, now } = await since((r) => {
      camera(r, false);
      edit(r, (b) => Object.assign(b.text[0] as Json, { glance: "another" }));
    }, noted);
    delete lock.apart;
    assert.deepEqual(pageLines(lock, now), [
      "the settings of format 9x16 changed",
      "scene 1's page or movement changed",
    ]);
    assert.deepEqual(differences(lock, now), [SIZE, "beats/b1/beat.json changed"]);
  });
});

describe("a moment held back as rounding", () => {
  /** At 24 fps before, then "land" moved by 0.08 s, and "go" by `go` seconds. */
  const at24 = (dir: string) => {
    const file = join(dir, "film.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"fps":25', '"fps":24'));
    const json = JSON.parse(readFileSync(join(dir, "beats/b1/beat.json"), "utf8"));
    json.cues = { land: { t: 0.08 }, go: { t: 0.2 } };
    writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(json));
  };
  const moving = (go: number) => (r: Rig) => {
    film(r, (f) => Object.assign(f, { fps: 25 }));
    beat(r, "b1", (b) => {
      b.cues.land = { t: 0.16 };
      b.cues.go = { t: 0.2 + go };
    });
  };
  const WANT = [
    "the film runs at 25 fps, not 24",
    `scene 1's page or movement changed; the moment "go" in scene 1 comes 0.19 s later`,
  ];

  test("does not vanish because another moment of its scene is told", async () => {
    const { owner } = await since(moving(0.2), at24);
    assert.deepEqual(owner, WANT);
  });

  test("nor against a fingerprint that kept no parts", async () => {
    const { lock, now } = await since(moving(0.2), at24);
    delete lock.apart;
    assert.deepEqual(pageLines(lock, now), WANT);
  });
});

describe("a told moment hides nothing else of its beat.json", () => {
  test("a text that leaves later beside a moved moment", async () => {
    const shown = (dir: string) => {
      const file = join(dir, "beats/b1/beat.json");
      const json = JSON.parse(readFileSync(file, "utf8"));
      json.text = [{ id: "hook", on: { t: 0 }, off: { t: 0.2 } }];
      writeFileSync(file, JSON.stringify(json));
    };
    const { owner } = await since(
      (r) =>
        r.change("beats/b1/beat.json", (b) => {
          (b.cues as Json).land = { t: 0.24 };
          Object.assign((b.text as Json[])[0] as Json, { off: { t: 0.3 } });
        }),
      shown,
    );
    assert.deepEqual(owner, [
      `scene 1's page or movement changed; the moment "land" in scene 1 comes 0.04 s later`,
    ]);
  });
});

describe("a scene served another scene's beat.json", () => {
  /** b2's page lies in b1's folder. */
  const shared = (dir: string) => {
    const file = join(dir, "beats/b1/beat.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.glanceAreas = [{ box: { "9x16": { x: 0, y: 0, w: 9, h: 9 } }, glance: "code" }];
    writeFileSync(file, JSON.stringify(json));
    repage(dir, "b2", "beats/b1");
  };

  test("is not told the other's note as its own", async () => {
    const { owner, agent } = await since(
      (r) =>
        r.change("beats/b1/beat.json", (b) => {
          Object.assign((b.glanceAreas as Json[])[0] as Json, { glance: "a sign" });
        }),
      shared,
    );
    assert.deepEqual(owner, ["scene 1's notes on what is seen and not read changed"]);
    assert.ok(agent.includes("beats/b1/beat.json changed"));
  });
});

describe("notes and many words take no place from a change", () => {
  test("notes in 23 scenes leave the length of the 24th", async () => {
    const noted = (dir: string) => {
      scenes(24)(dir);
      for (let i = 1; i <= 24; i++) {
        const file = join(dir, `beats/b${i}/beat.json`);
        const json = JSON.parse(readFileSync(file, "utf8"));
        json.glanceAreas = [];
        writeFileSync(file, JSON.stringify(json));
      }
    };
    const { owner } = await since((r) => {
      for (let i = 1; i <= 23; i++) r.change(`beats/b${i}/beat.json`, (b) => delete b.glanceAreas);
      r.change("film.json", (f) => Object.assign((f.beats as Json[])[23] as Json, { dur: 9 }));
    }, noted);
    assert.deepEqual(owner, [
      "scene 24 is 8.6 s longer",
      "the notes on what is seen and not read changed in scenes 1 to 23",
    ]);
  });

  test("many removed words are one line, a few a line each", async () => {
    const worded = (dir: string) => {
      const file = join(dir, "film.json");
      const json = JSON.parse(readFileSync(file, "utf8"));
      for (let i = 0; i < 6; i++) json.world.text[`w${i}`] = { en: "x" };
      writeFileSync(file, JSON.stringify(json));
    };
    const { owner, agent } = await since(
      (r) =>
        r.change("film.json", (f) => {
          const text = (f.world as { text: Json }).text;
          for (let i = 0; i < 6; i++) delete text[`w${i}`];
          text.one = { en: "x" };
        }),
      worded,
    );
    assert.deepEqual(owner, [
      'the words on screen "one" are new',
      '6 words on screen were taken out: "w0", "w1", "w2", "w3" and 2 more',
    ]);
    assert.ok(agent.includes('the words on screen "one" is new'), "the refusal is as it was");
  });
});

describe("the fingerprint's parts in the journal", () => {
  test("are read back, and one kept without them says nothing moved", async () => {
    const r = await rig();
    const now = lockOf({ dir: r.dir });
    const { apart: _, ...without } = now;
    for (const [id, lock] of [
      ["script", now],
      ["look", without],
    ] as const) {
      const stage = stageGraph().stages.find((s) => s.id === id);
      assert.ok(stage);
      r.journal.appendStage("demo", { ...stage, lock });
    }
    const [kept, older] = r.journal.submissions("demo").map((s) => s.stage.lock as FilmLock);
    assert.deepEqual(kept, now);
    assert.deepEqual(differences(older as FilmLock, now), []);
    assert.deepEqual(pageLines(older as FilmLock, now), []);
    assert.deepEqual(differences(now, older as FilmLock), []);
    assert.ok(Object.keys(now.formats).every((id) => !id.includes("\0")));
  });
});

describe("the owner reads a moment in seconds", () => {
  test("moved in one format, and taken out", async () => {
    const one = await since((r) =>
      r.change("beats/b1/beat.json", (b) => {
        (b.cues as Json).land = { t: 0.2, formats: { "9x16": { t: 0.32 } } };
      }),
    );
    assert.deepEqual(one.owner, ['the moment "land" in scene 1 comes 0.12 s later in 9x16']);
    const gone = await since((r) => beat(r, "b1", (b) => (b.cues = {})));
    assert.deepEqual(gone.owner, ['the moment "land" in scene 1 was taken out or has no time now']);
  });

  test("another frame rate alone moves no moment, though its frame number differs", async () => {
    const { owner, agent } = await since((r) => film(r, (f) => Object.assign(f, { fps: 60 })));
    assert.deepEqual(owner, ["the film runs at 60 fps, not 25"]);
    assert.ok(agent.includes('cue "land" of scene 1 is 7 frames later'), agent.join());
  });

  test("a moment moved along with the frame rate is told in seconds", async () => {
    const { owner } = await since((r) => {
      film(r, (f) => Object.assign(f, { fps: 60 }));
      beat(r, "b1", (b) => (b.cues.land = { t: 0.3 }));
    });
    assert.deepEqual(owner, [
      "the film runs at 60 fps, not 25",
      // At another rate a changed time is also told as movement: one held back as rounding may be in it.
      `scene 1's page or movement changed; the moment "land" in scene 1 comes 0.1 s later`,
    ]);
  });
});

describe("a page kept in another scene's look/", () => {
  const WAY =
    /b2's page .*9x16\.html is in beats\/b1\/look\/, where b1 keeps its look: move it into beats\/b2\//;

  test("is refused at the grey film, with where to move it", async () => {
    const r = await rig(stageGraph() as unknown as Json, (dir) =>
      repage(dir, "b2", "beats/b1/look/b2"),
    );
    r.through("script");
    await r.made("film/animatic");
    assert.match(await r.submit("script"), WAY);
  });

  for (const [name, link] of [
    ["a link into it", "beats/b1/look"],
    ["written Look/", undefined],
  ] as const) {
    test(`${name} is refused too`, async () => {
      const r = await rig(stageGraph() as unknown as Json, (dir) => {
        if (link) symlinkSync(join(dir, link), join(dir, "pages"));
        repage(dir, "b2", link ? "pages" : "beats/b1/Look");
      });
      assert.throws(() => lockOf({ dir: r.dir }), /where b1 keeps its look/);
    });
  }
});

describe("lockOf and moved", () => {
  test("says nothing of a film as it was, and names what differs", async () => {
    const r = await rig();
    const lock = lockOf({ dir: r.dir });
    assert.deepEqual(moved(lock, { dir: r.dir }), []);
    beat(r, "b1", (b) => (b.cues.land = { t: 0.12 }));
    assert.deepEqual(moved(lock, { dir: r.dir }), ['cue "land" of scene 1 is 2 frames earlier']);
  });
});
