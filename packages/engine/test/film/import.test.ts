/**
 * `importHashmap` on a made-up lab in the hash map's layout (`mini-lab.ts`): the new folder
 * validates, triggers name their words, every asset the film names has a manifest row, the
 * selector warning names its file and line, and the lab is never written.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { checkSync } from "../../src/checks/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { labPath, leftBehind, unlistable } from "../../src/film/hashmap.ts";
import { importHashmap, readFilm } from "../../src/film/index.ts";
import { beatCues } from "../../src/film/lab.ts";
import { readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";
import { type MiniLab, SELECTOR, writeMiniLab } from "./mini-lab.ts";

let tmp: string;
let mini: MiniLab;
let out: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-import-"));
  mini = writeMiniLab(join(tmp, "repo"));
  out = join(tmp, "films", "hashmap");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** Every file under `dir` with its size and mtime, to show a folder was not touched. */
function snapshot(dir: string): string[] {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const abs = join(d, name);
      const s = statSync(abs);
      if (s.isDirectory()) walk(abs);
      else files.push(`${relative(dir, abs)} ${s.size} ${s.mtimeMs}`);
    }
  };
  walk(dir);
  return files.sort();
}

const run = () => importHashmap({ from: mini.lab, to: out });

describe("importHashmap", () => {
  test("writes a film folder that validates against the Film Spec", async () => {
    await run();
    const f = readFilm(out);
    assert.equal(f.film.id, "hashmap");
    assert.equal(f.film.title, "Mini map");
    assert.deepEqual(Object.keys(f.beats), ["b1-open", "b2-turn"]);
    assert.equal(f.words.length, 4);
  });

  test("pins the default HyperFrames version and burns in no captions", async () => {
    await run();
    const { film } = readFilm(out);
    assert.deepEqual(film.runners, { hyperframes: DEFAULT_HYPERFRAMES_VERSION });
    assert.equal(film.deliverables, undefined);
  });

  test("carries the edit list's beats, voice slices, mix and held beat", async () => {
    await run();
    const { film } = readFilm(out);
    assert.ok("beats" in film);
    assert.deepEqual(film.beats[1], {
      id: "b2-turn",
      dur: 2,
      dir: "beats/b2-turn/",
      voice: { slice: [0.8, 2], at: 0.2 },
    });
    assert.deepEqual(film.sound.mix.voiceBus, { ratio: 3, attackMs: 5, releaseMs: 120 });
    assert.deepEqual(film.sound.mix.duck, { db: 4, downMs: 250, upMs: 500 });
    assert.deepEqual(film.sound.mix.targetLufs, { film: -16, share: -16, short: -14 });
    assert.equal(film.sound.mix.maxDbtp, -2.3);
    assert.deepEqual(film.sound.holds, [{ from: 2.5, to: 2.9 }]);
    assert.equal(
      film.timeline?.driver.kind === "voice" && film.timeline.driver.aligner.model,
      "forced-aligner-test",
    );
  });

  test("imports a trigger as its word's voice mark plus the picture's offset from it", async () => {
    await run();
    const { beats } = readFilm(out);
    assert.deepEqual(beats["b1-open"]?.triggers, { queue: { mark: "voice:w2.start", offset: 0 } });
    assert.deepEqual(beats["b2-turn"]?.triggers, {
      coat: { mark: "voice:w3.start", offset: 0.033 },
      "coat ends": { mark: "voice:w3.end", offset: 0 },
      "voice ends": { t: 1.4 },
    });
  });

  test("the sync check compares an imported trigger with its word, so a late one fails", async () => {
    await run();
    const f = readFilm(out);
    assert.ok("beats" in f.film);
    const { table } = buildCues({ film: f.film, beats: f.beats, words: f.words });
    const sync = checkSync({ film: f.film, table, words: f.words });
    const coat = sync.findings.find((x) => x.subject === 'b2-turn "coat"');
    assert.equal(coat?.ok, true, "33 ms is one frame at 30 fps");
    const late = structuredClone(f.beats);
    const trigger = late["b2-turn"]?.triggers.coat;
    if (trigger && "mark" in trigger) trigger.offset = 0.1;
    const moved = buildCues({ film: f.film, beats: late, words: f.words }).table;
    const after = checkSync({ film: f.film, table: moved, words: f.words });
    assert.equal(after.findings.find((x) => x.subject === 'b2-turn "coat"')?.ok, false);
  });

  test("imports cues as beat-local times, skipping notes and times outside the beat", async () => {
    await run();
    const { beats } = readFilm(out);
    assert.deepEqual(beats["b1-open"]?.cues, {
      card: { t: 0.2 },
      travel: [{ t: 0.3 }, { t: 0.5 }],
      typeSum: { t: 0.3, formats: { "16x9": { t: 0.3 }, "9x16": { t: 0.4 }, "1x1": { t: 0.4 } } },
    });
  });

  test("warns when a format's time lies outside the beat, and drops it", async () => {
    const file = join(mini.lab, "beats", "b1-open", "beat.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues.outOne = { "16x9": 0.3, "9x16": 5 };
    lab.cues.noWide = { "9x16": 0.2 };
    writeFileSync(file, JSON.stringify(lab));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => [w.message, w.file]),
      [
        [
          'b1-open cue "outOne": its 9x16 time is outside the beat; 9x16 keeps 16x9\'s',
          "beats/b1-open/beat.json",
        ],
        [
          'b1-open cue "noWide" has no 16x9 time inside the beat, so it was not imported',
          "beats/b1-open/beat.json",
        ],
      ],
    );
    const cues = readFilm(out).beats["b1-open"]?.cues ?? {};
    assert.deepEqual(cues.outOne, { t: 0.3, formats: { "16x9": { t: 0.3 } } });
    assert.equal(cues.noWide, undefined);
  });

  test("names shot.json in the warnings for cues it times per format", async () => {
    const file = join(mini.lab, "beats", "b2-turn", "shot.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues.slide = { "16x9": 0.55, "9x16": 5 };
    writeFileSync(file, JSON.stringify(lab));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => [w.message, w.file]),
      [
        [
          'b2-turn cue "slide": its 9x16 time is outside the beat; 9x16 keeps 16x9\'s',
          "beats/b2-turn/shot.json",
        ],
        [
          'b2-turn cue "slide" is timed per format in shot.json; the approved mix moved effects ' +
            "only on beat.json's cues, so an effect on this one moves here but did not there",
          "beats/b2-turn/shot.json",
        ],
      ],
    );
  });

  test("warns once of an effect on a spaced per-format cue in shot.json", async () => {
    const file = join(mini.lab, "beats", "b2-turn", "shot.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues["coat gap"] = { "16x9": 0.55, "9x16": 0.7 };
    writeFileSync(file, JSON.stringify(lab));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => [w.message, w.file]),
      [
        [
          'b2-turn effect s0 is at cue "coat gap"\'s 16x9 time, but a mark cannot name a cue ' +
            "with a space, so the effect keeps 16x9's time in every format",
          "beats/b2-turn/beat.json",
        ],
      ],
    );
    const slide = readFilm(out).beats["b2-turn"]?.sfx.find((e) => e.id === "s0");
    assert.deepEqual(slide?.at, { t: 0.55 });
  });

  test("marks an effect on a markable per-format cue in shot.json, with one warning", async () => {
    const file = join(mini.lab, "beats", "b2-turn", "shot.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues.coatSlide = { "16x9": 0.55, "9x16": 0.7 };
    writeFileSync(file, JSON.stringify(lab));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => w.file),
      ["beats/b2-turn/shot.json"],
    );
    const slide = readFilm(out).beats["b2-turn"]?.sfx.find((e) => e.id === "s0");
    assert.deepEqual(slide?.at, { mark: "beat:b2-turn.cue:coatSlide" });
  });

  test("warns that a format value which is not a number is not a time, and drops it", async () => {
    const file = join(mini.lab, "beats", "b1-open", "beat.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues.textTall = { "16x9": 0.2, "9x16": "0.4" };
    lab.cues.textWide = { "16x9": "0.2", "9x16": 0.4 };
    writeFileSync(file, JSON.stringify(lab));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => w.message),
      [
        'b1-open cue "textTall": its 9x16 value is not a time; 9x16 keeps 16x9\'s',
        'b1-open cue "textWide": its 16x9 value is not a time, so it was not imported',
      ],
    );
    const cues = readFilm(out).beats["b1-open"]?.cues ?? {};
    assert.deepEqual(cues.textTall, { t: 0.2, formats: { "16x9": { t: 0.2 } } });
    assert.equal(cues.textWide, undefined);
  });

  test("tells a value that is not a time from a time outside the beat, whatever its type", () => {
    const file = join(mini.lab, "beats", "b1-open", "beat.json");
    const lab = JSON.parse(readFileSync(file, "utf8"));
    lab.cues = {
      nul: { "16x9": 0.2, "9x16": null },
      boo: { "16x9": 0.2, "1x1": true },
      obj: { "16x9": 0.2, "9x16": { t: 0.4 } },
      arr: { "16x9": [0.2], "9x16": 0.4 },
      neg: { "16x9": 0.2, "9x16": -0.1 },
    };
    writeFileSync(file, JSON.stringify(lab));
    const warned: [string, string][] = [];
    const cues = beatCues(realpathSync(mini.lab), "b1-open", 1, (message, at) =>
      warned.push([message, at]),
    );
    assert.deepEqual(warned, [
      [
        'b1-open cue "nul": its 9x16 value is not a time; 9x16 keeps 16x9\'s',
        "beats/b1-open/beat.json",
      ],
      [
        'b1-open cue "boo": its 1x1 value is not a time; 1x1 keeps 16x9\'s',
        "beats/b1-open/beat.json",
      ],
      [
        'b1-open cue "obj": its 9x16 value is not a time; 9x16 keeps 16x9\'s',
        "beats/b1-open/beat.json",
      ],
      [
        'b1-open cue "arr": its 16x9 value is not a time, so it was not imported',
        "beats/b1-open/beat.json",
      ],
      [
        'b1-open cue "neg": its 9x16 time is outside the beat; 9x16 keeps 16x9\'s',
        "beats/b1-open/beat.json",
      ],
    ]);
    assert.equal(cues.arr, undefined);
  });

  test("plays an effect at a per-format cue's 16:9 time on that cue, in each format", async () => {
    await run();
    const f = readFilm(out);
    const sfx = f.beats["b1-open"]?.sfx ?? [];
    assert.deepEqual(
      sfx.map((e) => [e.what, e.at]),
      [
        ["tick", { t: 0.4 }],
        ["hook retracts", { t: 0.5 }],
        ["the sum types", { mark: "beat:b1-open.cue:typeSum" }],
      ],
    );
    assert.ok("beats" in f.film);
    const { table, issues } = buildCues({ film: f.film, beats: f.beats, words: f.words });
    assert.deepEqual(issues, []);
    const types = table.cues.find(
      (c) => c.kind === "sfx" && c.beat === "b1-open" && c.name === "s2",
    );
    assert.deepEqual([types?.t, types?.formats], [0.3, { "16x9": 0.3, "9x16": 0.4, "1x1": 0.4 }]);
  });

  test("warns when an effect sits on a per-format cue whose name cannot be a mark", async () => {
    const beatFile = join(mini.lab, "beats", "b1-open", "beat.json");
    const lab = JSON.parse(readFileSync(beatFile, "utf8"));
    lab.cues["type gap"] = { "16x9": 0.75, "9x16": 0.8 };
    writeFileSync(beatFile, JSON.stringify(lab));
    const sfxFile = join(mini.lab, "beats", "b1-open", "sfx.json");
    const sfx = JSON.parse(readFileSync(sfxFile, "utf8"));
    sfx.events.push({ t: 0.75, synth: "tick", gain_db: -20, what: "the gap" });
    writeFileSync(sfxFile, JSON.stringify(sfx));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format").map((w) => [w.message, w.file]),
      [
        [
          'b1-open effect s4 is at cue "type gap"\'s 16x9 time, but a mark cannot name a cue ' +
            "with a space, so the effect keeps 16x9's time in every format",
          "beats/b1-open/beat.json",
        ],
      ],
    );
    const gap = readFilm(out).beats["b1-open"]?.sfx.find((e) => e.what === "the gap");
    assert.deepEqual(gap?.at, { t: 0.75 });
  });

  test("does not warn of an effect on a guest's per-format cue, which the mix never moved", async () => {
    const beatFile = join(mini.lab, "beats", "b1-open", "beat.json");
    const lab = JSON.parse(readFileSync(beatFile, "utf8"));
    lab.cues.guests = [{ key: "g1", at: 0.5 }];
    lab.cues.guest = { pop: { "16x9": 0.2, "9x16": 0.3 } };
    writeFileSync(beatFile, JSON.stringify(lab));
    const sfxFile = join(mini.lab, "beats", "b1-open", "sfx.json");
    const sfx = JSON.parse(readFileSync(sfxFile, "utf8"));
    sfx.events.push({ t: 0.7, synth: "tick", gain_db: -20, what: "guest pop" });
    writeFileSync(sfxFile, JSON.stringify(sfx));
    const { warnings } = await run();
    assert.deepEqual(
      warnings.filter((w) => w.code === "cue-format"),
      [],
    );
    const pop = readFilm(out).beats["b1-open"]?.sfx.find((e) => e.what === "guest pop");
    assert.deepEqual(pop?.at, { t: 0.7 });
  });

  test("gives every effect an asset row and leaves the score placeholders out", async () => {
    await run();
    const { beats } = readFilm(out);
    const ids = new Set(readManifest(out).map((a) => a.id));
    const sfx = Object.values(beats).flatMap((b) => b.sfx);
    assert.deepEqual(
      sfx.map((e) => e.what),
      ["tick", "hook retracts", "the sum types", "coat handed over"],
    );
    for (const e of sfx) assert.ok(ids.has(e.asset), `${e.asset} has a manifest row`);
    const synth = readManifest(out).find(
      (a) => a.provider === "framevise" && a.capability === "sfx",
    );
    assert.deepEqual(synth?.params, { recipe: "knock", f0: 330 });
    assert.ok(existsSync(join(out, synth?.files[0]?.path ?? "missing")));
  });

  test("writes the lab's lines, the take and the effects as valid manifest rows", async () => {
    const r = await run();
    const rows = readManifest(out);
    assert.equal(rows.length, r.assets);
    assert.equal(
      rows.filter((a) => /lab's manifest\.jsonl, line/.test(a.source?.note ?? "")).length,
      2,
    );
    const take = rows.find((a) => a.id === "timeline-take");
    assert.equal(take?.files[0]?.path, "timeline/take.mp3");
    const { film } = readFilm(out);
    assert.equal(film.sound.music?.asset, "sound-music-track");
    assert.ok(rows.some((a) => a.id === "sound-music-track"));
  });

  test("writes every row with what it is and who made it, and no backend", async () => {
    await run();
    // The file as written, not read back: reading maps an old backend and would hide one.
    const rows = readFileSync(join(out, "manifest.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      rows
        .map((r) => [r.id, r.capability, r.provider, r.cost.provider ?? null, "backend" in r])
        .sort(),
      [
        ["art-queue", "image", "comfy-cloud", "comfy-cloud", false],
        ["beats-b1-open-audio-tick", "sfx", "user", null, false],
        ["sound-music-track", "music", "local-edit", null, false],
        ["sound-sfx-slide", "sfx", "user", null, false],
        ["sound-sfx-synth-knock-330", "sfx", "framevise", null, false],
        ["timeline-take", "voice", "tts", null, false],
      ],
    );
  });

  test("warns on the line that selects by visible text, naming the file and line", async () => {
    const r = await run();
    const flagged = r.warnings.filter((w) => w.code === "text-selector");
    assert.deepEqual(
      flagged.map((w) => `${w.file}:${w.line}`),
      [`${SELECTOR.file}:${SELECTOR.line}`],
    );
    assert.match(flagged[0]?.message ?? "", /textContent === 'No\.'/);
  });

  test("says a comfy-cloud line's credits are not in manifest.jsonl, naming notes.md:100", async () => {
    const r = await run();
    const credits = r.warnings.filter((w) => w.code === "credits-unrecorded");
    assert.equal(credits.length, 1);
    assert.match(credits[0]?.message ?? "", /line 1 .*manifest\.jsonl records no credits/);
    assert.match(credits[0]?.message ?? "", /notes\.md:100 has a credits counter reading/);
  });

  test("records the lab's stages in order, with the recorded approvals as imported decisions", async () => {
    const r = await run();
    assert.deepEqual(
      r.work.map((w) => `${w.stage}${w.decision ? ":approve" : ""}`),
      ["research", "concept:approve", "look", "styleframes:approve", "script", "beat:approve"],
    );
    assert.match(r.work.find((w) => w.stage === "script")?.note?.text ?? "", /lab decision 90/);
    const concept = r.work.find((w) => w.stage === "concept")?.decision;
    assert.equal(concept?.source, "imported");
    assert.equal(concept?.at, statSync(join(mini.lab, "treatment.md")).mtime.toISOString());
    assert.match(concept?.note ?? "", /lab decision 62.*mtime of treatment\.md/);
    assert.equal(r.definition.mode, "lab");
  });

  test("keeps the imported decisions in decision order, clamping a date that runs backwards", async () => {
    const date = (path: string, at: string) =>
      utimesSync(join(mini.lab, path), new Date(at), new Date(at));
    date("treatment.md", "2026-05-01T10:00:00Z");
    date("styleframes/sheet.png", "2026-05-02T21:49:00Z");
    date("beat-resize/renders/resize-16x9.mp4", "2026-05-02T21:47:00Z");
    const decided = (await run()).work.flatMap((w) => (w.decision ? [w] : []));
    const ats = decided.map((w) => w.decision?.at ?? "");
    assert.deepEqual([...ats].sort(), ats);
    const last = decided.at(-1)?.decision;
    assert.equal(last?.at, "2026-05-02T21:49:00.000Z");
    assert.match(
      last?.note ?? "",
      /not by the mtime of beat-resize.*2026-05-02T21:47:00\.000Z, earlier/,
    );
    assert.match(decided[0]?.decision?.note ?? "", /Dated by the mtime of treatment\.md/);
  });

  test("copies no renders and never writes in the lab", async () => {
    const before = snapshot(mini.root);
    await run();
    assert.deepEqual(snapshot(mini.root), before);
    assert.equal(existsSync(join(out, "beats", "b1-open", "renders")), false);
  });

  test("refuses a folder that is not the hash map lab", async () => {
    rmSync(join(mini.lab, "film", "edl.md"));
    await assert.rejects(
      run,
      (e: unknown) => e instanceof RefusalError && e.body.error === "not_found",
    );
    assert.equal(existsSync(out), false);
  });

  test("refuses a target inside the lab, or one that is not empty", async () => {
    await assert.rejects(
      () => importHashmap({ from: mini.lab, to: join(mini.lab, "film-out") }),
      /outside the lab/,
    );
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "keep.txt"), "mine");
    await assert.rejects(run, /not an empty folder/);
    assert.deepEqual(readdirSync(out), ["keep.txt"]);
  });

  const unlisted: [string, RegExp, () => () => void][] = [
    [
      "a beat that is a file",
      /beats\/b2-turn is not a folder/,
      () => {
        rmSync(join(mini.lab, "beats", "b2-turn"), { recursive: true });
        writeFileSync(join(mini.lab, "beats", "b2-turn"), "x");
        return () => {};
      },
    ],
    [
      "a checks/ that is a file",
      /checks is not a folder/,
      () => {
        rmSync(join(mini.lab, "checks"), { recursive: true });
        writeFileSync(join(mini.lab, "checks"), "x");
        return () => {};
      },
    ],
    [
      "a beat folder it may not list",
      /beats\/b1-open\/assets cannot be listed \(EACCES\)/,
      () => {
        const assets = join(mini.lab, "beats", "b1-open", "assets");
        chmodSync(assets, 0o000);
        return () => chmodSync(assets, 0o700);
      },
    ],
    [
      // Listed, but no name in it can be looked up: the walk's lstat of each entry fails.
      "a beat folder it may list but not search",
      /beats\/b1-open\/assets cannot be listed \(EACCES\)/,
      () => {
        const assets = join(mini.lab, "beats", "b1-open", "assets");
        chmodSync(assets, 0o600);
        return () => chmodSync(assets, 0o700);
      },
    ],
  ];
  for (const [name, message, layout] of unlisted) {
    test(`refuses ${name}, leaving no folder`, async () => {
      const undo = layout();
      try {
        await assert.rejects(
          run,
          (e: unknown) =>
            e instanceof RefusalError && e.body.error === "validation" && message.test(e.message),
        );
      } finally {
        undo();
      }
      assert.equal(existsSync(out), false);
    });
  }

  test("skips a symlink loop inside a beat folder, with a warning", async () => {
    const loop = join(mini.lab, "beats", "b1-open", "assets", "loop");
    symlinkSync(loop, loop);
    const { warnings } = await run();
    assert.ok(
      warnings.some(
        (w) => w.code === "symlink-skipped" && /b1-open\/assets\/loop is a symlink/.test(w.message),
      ),
    );
  });

  test("refuses a lab folder it cannot list by its error, or leaves the error alone", () => {
    // ELOOP and EINVAL come only from a race (import-hostile.test.ts), so the mapping is also
    // checked on its own.
    assert.deepEqual(
      ["ENOTDIR", "EACCES", "EPERM", "ELOOP", "EINVAL", "ENOENT", "EIO", undefined].map(unlistable),
      [
        "is not a folder",
        "cannot be listed (EACCES)",
        "cannot be listed (EPERM)",
        "cannot be listed (ELOOP)",
        "cannot be listed (EINVAL)",
        undefined,
        undefined,
        undefined,
      ],
    );
  });

  test("names a lab folder it refuses by its path in the lab, and the lab root by the lab", () => {
    // The import never lists the lab root itself, so the naming is checked on its own.
    const lab = join(tmp, "repo", "lab");
    assert.deepEqual(
      [lab, join(lab, "beats", "b1-open")].map((folder) => labPath(lab, folder)),
      [`the lab ${lab}`, "beats/b1-open"],
    );
  });

  test("removes what it wrote when the import fails part way", async () => {
    rmSync(join(mini.lab, "beats", "b2-turn"), { recursive: true });
    await assert.rejects(run, /no beats\/b2-turn/);
    assert.equal(existsSync(out), false);
    assert.equal(existsSync(join(tmp, "films")), false);
  });

  test("keeps the import's own error when removing what it wrote fails, naming what was left", async () => {
    rmSync(join(mini.lab, "beats", "b2-turn"), { recursive: true });
    // A large beat file keeps the copy busy while research/ is made read-only, so the import goes
    // on to refuse beat b2-turn and then cannot remove research/'s folders.
    writeFileSync(
      join(mini.lab, "beats", "b1-open", "assets", "zz-big.bin"),
      Buffer.alloc(32 << 20),
    );
    const research = join(out, "research");
    let settled = false;
    const importing = run().finally(() => {
      settled = true;
    });
    try {
      while (!settled && !existsSync(join(out, "beats", "b1-open", "assets"))) {
        await new Promise((tick) => setTimeout(tick, 1));
      }
      assert.equal(settled, false, "the import ended before research/ could be made read-only");
      chmodSync(research, 0o500);
      await assert.rejects(importing, (e: unknown) => {
        assert.ok(e instanceof RefusalError);
        assert.match(e.message, /no beats\/b2-turn/);
        assert.ok(e.cause instanceof Error, "the failed removal is not the refusal's cause");
        assert.match(e.cause.message, /^the failed import left \S+\/films\/hashmap behind: /);
        return true;
      });
      assert.equal(existsSync(research), true, "the removal did not fail");
    } finally {
      if (existsSync(research)) chmodSync(research, 0o700);
    }
  });

  test("names what a failed undo left behind when the import's error has a cause already", () => {
    // Nothing the import throws carries a cause today, so the rule is checked on its own.
    const e = new Error("refused", { cause: new Error("the disk is full") });
    leftBehind(e, "/films/hashmap", new Error("EACCES: permission denied"));
    assert.ok(e.cause instanceof Error);
    assert.equal(
      e.cause.message,
      "the failed import left /films/hashmap behind: Error: EACCES: permission denied; " +
        "the import's error was caused by: the disk is full",
    );
  });

  test("leaves an error that refuses a cause as it is, without throwing over it", () => {
    const inner = new Error("inner");
    const frozen = Object.freeze(new Error("frozen", { cause: inner }));
    assert.doesNotThrow(() => leftBehind(frozen, "/films/hashmap", new Error("EBUSY")));
    assert.equal(frozen.cause, inner);
  });
});
