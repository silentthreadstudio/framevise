/**
 * The runner over a film folder made here: one spoken beat and one drawn beat, every file made
 * with ffmpeg. What matters most: nothing that could not be judged is ever passed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import type { Beat, BeatFilm } from "@framevise/spec";
import type { CheckKind, CheckReport } from "../../src/checks/report.ts";
import { CHECK_KINDS, FLOORS_SOURCE, MANIFEST_MAX_BYTES, runChecks } from "../../src/checks/run.ts";
import { buildCues } from "../../src/cues/index.ts";
import { filmState } from "../../src/film/fingerprint.ts";
import { readFilm } from "../../src/film/index.ts";
import { recordVideo } from "../../src/jobs/fonts.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-run-");
after(tmp.cleanup);

const WORDS = [{ id: "w1", text: "hook", start: 0.2, end: 0.6 }];
const SIZE = "160x90";
/** Seconds of each beat. */
const DUR = 1;

/** b1 speaks "hook"; b2 is drawn, with a trigger no word could spell. */
const BEATS = (): Record<string, Beat> => ({
  b1: beat("b1", { triggers: { hook: { t: 0.2 } } }),
  b2: beat("b2", { triggers: { drop: { t: 0.5 } } }),
});

function theFilm(change: (f: BeatFilm) => void = () => {}): BeatFilm {
  const f = film([beatRef("b1", DUR, { slice: [0, 1], at: 0 }), beatRef("b2", DUR)], {
    formats: ["16x9"],
  });
  f.formats = { "16x9": smallFormat(160, 90) };
  change(f);
  return f;
}

function put(dir: string, path: string, content: unknown): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(
    join(dir, path),
    typeof content === "string" ? content : JSON.stringify(content, null, 2),
  );
}

/** A film folder with its spec and words, and nothing made from them. */
function folder(name: string, f: BeatFilm = theFilm(), beats = BEATS()): string {
  const dir = join(tmp.dir, name);
  put(dir, "film.json", f);
  for (const [id, b] of Object.entries(beats)) put(dir, `beats/${id}/beat.json`, b);
  put(dir, "timeline/words.json", WORDS);
  return dir;
}

/** The cue table the folder's files give, as `cues build` writes it. */
function putCues(dir: string): void {
  const { film: f, beats, words } = readFilm(dir);
  put(dir, "cues.json", buildCues({ film: f as BeatFilm, beats, words }).table);
}

/** A moving picture, `seconds` long, with a tone at about -16 LUFS unless `silent`. */
async function render(
  dir: string,
  path: string,
  seconds: number,
  opts: { vf?: string; silent?: boolean } = {},
): Promise<void> {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  await ffmpeg([
    ...["-f", "lavfi", "-i", `testsrc2=s=${SIZE}:r=30:d=${seconds}`],
    ...(opts.silent
      ? []
      : [
          "-f",
          "lavfi",
          "-i",
          `sine=f=997:r=48000:d=${seconds},volume=2.1dB,pan=stereo|c0=c0|c1=c0`,
        ]),
    ...(opts.vf ? ["-vf", opts.vf] : []),
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", "-c:a", "aac", "-b:a", "192k"],
    join(dir, path),
  ]);
}

const DELIVERABLE = "film/renders/cue-test-16x9.mp4";

/** A manifest line giving the asset the file at `path`. */
function row(dir: string, id: string, path: string): string {
  const sha256 = createHash("sha256")
    .update(readFileSync(join(dir, path)))
    .digest("hex");
  return `${JSON.stringify({
    id,
    kind: "audio",
    files: [{ path, sha256 }],
    tool: "ffmpeg",
    capability: "sfx",
    provider: "user",
    cost: { credits: 0 },
    licence: { id: "own", commercial: "yes" },
    made: { at: "2026-01-01T00:00:00Z" },
  })}\n`;
}

const run = (dir: string, kinds: readonly CheckKind[] = CHECK_KINDS) =>
  runChecks(readFilm(dir), kinds);

const told = (reports: CheckReport[]) =>
  Object.fromEntries(reports.map((r) => [r.kind, r.findings.map((f) => f.ok)]));

/** Zeroes the picture packets from the `from`th on; the file keeps its length and its header. */
function breakFrames(file: string, from: number): void {
  const packets = packetsOf(file, "v");
  const bytes = readFileSync(file);
  for (const [size, pos] of packets.slice(from)) bytes.fill(0, pos, pos + size);
  writeFileSync(file, bytes);
}

/** Flips a byte in each sound packet of the second half: ffmpeg says so and exits 0. */
function breakSound(file: string): void {
  const packets = packetsOf(file, "a");
  const bytes = readFileSync(file);
  for (const [size, pos] of packets.slice(packets.length >> 1)) {
    const at = pos + (size >> 1);
    bytes[at] = (bytes[at] as number) ^ 0x5a;
  }
  writeFileSync(file, bytes);
}

/** Each packet's size and place in the file. */
function packetsOf(file: string, stream: "v" | "a"): [number, number][] {
  return execFileSync("ffprobe", [
    ...["-v", "error", "-select_streams", stream, "-show_entries", "packet=pos,size"],
    ...["-of", "csv=p=0", file],
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(",").map(Number) as [number, number]);
}

describe("runChecks over a film folder", () => {
  test("does not pass a video made with a stand-in font", { timeout: 120_000 }, async () => {
    const dir = folder("stand-in");
    await render(dir, DELIVERABLE, 2 * DUR);
    recordVideo(dir, DELIVERABLE, ["drawn with a stand-in because Zz 400 could not be fetched"]);
    const [length] = await run(dir, ["length"]);
    assert.equal(length?.ok, false);
    assert.match(length?.findings[0]?.message ?? "", /stand-in because Zz 400/);
    recordVideo(dir, DELIVERABLE, []);
    const [again] = await run(dir, ["length"]);
    assert.equal(again?.ok, true, JSON.stringify(again));
  });

  test("judges nothing, and passes nothing, where nothing was made", async () => {
    const reports = await run(folder("empty"));
    assert.deepEqual(
      reports.map((r) => r.kind),
      CHECK_KINDS,
    );
    // The film has no effect, so that check has nothing to judge and holds nothing back.
    for (const r of reports.filter((r) => r.kind !== "onsets")) {
      assert.equal(r.ok, false, r.kind);
      assert.ok(r.findings.length > 0, r.kind);
      assert.deepEqual(
        r.findings.filter((f) => f.ok !== null),
        [],
        r.kind,
      );
    }
    assert.deepEqual(
      reports.find((r) => r.kind === "onsets")?.findings.map((f) => [f.ok, f.message]),
      [[true, "does not apply: the film has no effect"]],
    );
  });

  test("passes a spoken beat beside a drawn one, and says what it did not judge", {
    timeout: 120_000,
  }, async () => {
    const dir = folder("made");
    await render(dir, DELIVERABLE, 2 * DUR);
    putCues(dir);
    mkdirSync(join(dir, "sound/stems"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=2"],
      ...[
        "-af",
        "volume=enable='not(between(t\\,0.2\\,0.6))':volume=0",
        join(dir, "sound/stems/voice.wav"),
      ],
    ]);
    const reports = await run(dir);
    const by = told(reports);
    assert.deepEqual(by.sync, [true, null]);
    assert.match(
      reports.find((r) => r.kind === "sync")?.findings[1]?.message ?? "",
      /plays no words/,
    );
    for (const kind of ["length", "loudness", "blank", "freeze", "cue-range", "voice-cuts"]) {
      assert.deepEqual(by[kind], [true], `${kind}: ${JSON.stringify(reports)}`);
    }
    assert.ok(
      by["word-cuts"]?.every((ok) => ok === true),
      JSON.stringify(by["word-cuts"]),
    );
    assert.deepEqual(by.motion, [true, true]);
    assert.deepEqual(by.onsets, [true]);
    for (const kind of ["joins", "picture", "determinism", "fade-boxes"]) {
      assert.deepEqual(by[kind], [null], kind);
    }
    assert.deepEqual(
      reports.flatMap((r) => r.findings.filter((f) => f.ok === false)),
      [],
    );
    // Files are named by their path in the folder.
    assert.equal(reports.find((r) => r.kind === "length")?.findings[0]?.subject, DELIVERABLE);
  });

  test("takes the loudness target and the share copy's from film.json", {
    timeout: 120_000,
  }, async () => {
    const dir = folder(
      "targets",
      theFilm((f) => {
        f.sound.mix.targetLufs = { film: -16, share: -30, short: -14 };
      }),
    );
    await render(dir, DELIVERABLE, 2);
    await render(dir, "film/renders/cue-test-16x9-share.mp4", 2);
    const [r] = await run(dir, ["loudness"]);
    assert.deepEqual(
      r?.findings.map((f) => f.ok),
      [true, false],
      JSON.stringify(r),
    );
    assert.match(r?.findings[1]?.message ?? "", /\(-30 ± 0\.5\)/);
  });

  test("does not judge a silent deliverable's loudness", async () => {
    const dir = folder("silent");
    await render(dir, DELIVERABLE, 2, { silent: true });
    const [r] = await run(dir, ["loudness"]);
    assert.deepEqual(
      r?.findings.map((f) => [f.ok, f.message]),
      [[null, "has no sound to measure"]],
    );
  });

  test("feeds the film's intended black and still to blank and motion", {
    timeout: 120_000,
  }, async () => {
    const black = "drawbox=t=fill:color=black:enable='between(n\\,30\\,44)'";
    const declared = folder(
      "declared",
      theFilm((f) => {
        f.intendedBlack = [{ from: 1, to: 1.5 }];
      }),
    );
    const undeclared = folder("undeclared");
    for (const dir of [declared, undeclared]) await render(dir, DELIVERABLE, 2, { vf: black });
    assert.deepEqual(told(await run(declared, ["blank"])).blank, [true]);
    assert.deepEqual(told(await run(undeclared, ["blank"])).blank, [false]);

    // 1.2 s held at the start, 2.8 s moving: 30 % still.
    const hold = "drawbox=t=fill:color=gray:enable='lt(n\\,36)'";
    const held = folder(
      "held",
      theFilm((f) => {
        f.intendedStill = [{ from: 0, to: 1.2, reason: "title" }];
      }),
    );
    const bare = folder("bare");
    for (const dir of [held, bare]) await render(dir, DELIVERABLE, 4, { vf: hold });
    const rests = async (dir: string) =>
      (await run(dir, ["motion"]))[0]?.findings.flatMap((f) => f.note ?? []);
    assert.deepEqual(await rests(held), []);
    // Undeclared, the same hold is a warning (D119).
    assert.deepEqual(await rests(bare), ["a rest of 1.20 s"]);
  });

  test("judges each beat's render where there is no deliverable, and no share of one", {
    timeout: 120_000,
  }, async () => {
    // Black 1 s into the film, which is the start of b2's own render.
    const dir = folder(
      "beats",
      theFilm((f) => {
        f.intendedBlack = [{ from: 1, to: 1.5 }];
      }),
    );
    await render(dir, "beats/b2/renders/b2-16x9.mp4", DUR, {
      vf: "drawbox=t=fill:color=black:enable='lt(n\\,15)'",
    });
    const reports = await run(dir, ["length", "blank", "motion", "loudness"]);
    assert.deepEqual(told(reports), {
      length: [true, null],
      blank: [true, null],
      motion: [true, null, null],
      loudness: [null],
    });
    assert.match(reports[1]?.findings[1]?.message ?? "", /1 beats have no render/);
  });

  test("does not judge by a cue table that is not what the files give now", async () => {
    const dir = folder("stale");
    putCues(dir);
    put(dir, "beats/b1/beat.json", beat("b1", { triggers: { hook: { t: 0.7 } } }));
    const reports = await run(dir, ["sync", "cue-range"]);
    for (const r of reports) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [null],
        r.kind,
      );
      assert.match(r.findings[0]?.message ?? "", /build the cues again/);
    }
    putCues(dir);
    assert.deepEqual(told(await run(dir, ["sync"])).sync, [false, null]);
  });

  test("times an effect against the picture cue it sits on", { timeout: 60_000 }, async () => {
    const beats = BEATS();
    beats.b2 = beat("b2", {
      cues: { land: { t: 0.5 } },
      sfx: [
        { id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, kind: "action", what: "lands" },
        { id: "loose", at: { t: 0.9 }, asset: "tick", gainDb: 0, kind: "action", what: "loose" },
        { id: "gone", at: { t: 0.5 }, asset: "missing", gainDb: 0, kind: "action", what: "gone" },
      ],
    });
    const dir = folder("effects", theFilm(), beats);
    putCues(dir);
    mkdirSync(join(dir, "sound"), { recursive: true });
    // A click 40 ms into the file: 1.2 frames after its cue.
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=f=2000:r=48000:d=0.1"],
      ...["-af", "adelay=40", join(dir, "sound/tick.wav")],
    ]);
    put(dir, "manifest.jsonl", row(dir, "tick", "sound/tick.wav"));
    const [r] = await run(dir, ["onsets"]);
    assert.deepEqual(
      r?.findings.map((f) => [f.ok, f.subject.replace(/ at .*/, "")]),
      [
        [false, 'b2 effect "gone"'],
        [true, 'b2 effect "on"'],
        [null, 'b2 effect "loose"'],
      ],
      JSON.stringify(r),
    );
  });

  test("passes nothing where there is nothing to look at", async () => {
    // A sound file where the picture should be: a picture filter finds nothing wrong with it.
    const sound = folder("sound-only", theFilm(), { b1: beat("b1", {}), b2: beat("b2", {}) });
    mkdirSync(join(sound, "film/renders"), { recursive: true });
    await ffmpeg([...["-f", "lavfi", "-i", "sine=f=997:d=2"], join(sound, DELIVERABLE)]);
    for (const r of await run(sound, ["length", "blank", "freeze", "motion", "floors"])) {
      assert.deepEqual(
        r.findings.map((f) => [f.ok, f.message]),
        [[false, "has no picture"]],
        r.kind,
      );
    }
    // No cue at all, and a render too short for floors to read a frame of.
    putCues(sound);
    assert.deepEqual(
      (await run(sound, ["cue-range"]))[0]?.findings.map((f) => [f.ok, f.message]),
      [[true, "does not apply: the film has no cue"]],
    );
    const short = folder("short");
    await render(short, DELIVERABLE, 0.3);
    assert.deepEqual(told(await run(short, ["floors"])).floors, [null]);
  });

  test("fails every kind that reads frames on a picture that does not decode whole", {
    timeout: 120_000,
  }, async () => {
    const dir = folder("damaged");
    // No B frames, so the packets broken are the last frames shown.
    mkdirSync(join(dir, "film/renders"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", `testsrc2=s=${SIZE}:r=30:d=2`, "-c:v", "libx264", "-bf", "0"],
      join(dir, DELIVERABLE),
    ]);
    breakFrames(join(dir, DELIVERABLE), 45);
    for (const r of await run(dir, ["length", "blank", "freeze", "motion", "floors"])) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [false],
        `${r.kind}: ${JSON.stringify(r.findings)}`,
      );
      assert.match(
        r.findings[0]?.message ?? "",
        /read 45 of 60 frames; frame 45 is the first that cannot be read/,
        r.kind,
      );
      assert.equal(r.findings[0]?.subject, DELIVERABLE);
    }
  });

  test("fails the check that reads a sound ffmpeg reports errors in, by name", {
    timeout: 120_000,
  }, async () => {
    const beats = BEATS();
    beats.b2 = beat("b2", {
      cues: { land: { t: 0.5 } },
      sfx: [{ id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, kind: "action", what: "lands" }],
    });
    const dir = folder("bad-sound", theFilm(), beats);
    putCues(dir);
    mkdirSync(join(dir, "sound/stems"), { recursive: true });
    // AAC under the stem's and an effect's names: ffmpeg reads what the bytes are.
    for (const path of ["sound/tick.m4a", "sound/stems/voice.wav"]) {
      await ffmpeg([
        ...["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=2", "-c:a", "aac", "-f", "mp4"],
        join(dir, path),
      ]);
      breakSound(join(dir, path));
    }
    put(dir, "manifest.jsonl", row(dir, "tick", "sound/tick.m4a"));
    await render(dir, DELIVERABLE, 2);
    breakSound(join(dir, DELIVERABLE));
    const reports = await run(dir, ["loudness", "onsets", "voice-cuts", "word-cuts"]);
    for (const [i, name] of [DELIVERABLE, "sound/tick.m4a", "voice.wav", "voice.wav"].entries()) {
      const r = reports[i] as CheckReport;
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [false],
        `${r.kind}: ${JSON.stringify(r.findings)}`,
      );
      assert.match(r.findings[0]?.message ?? "", /does not decode cleanly/, r.kind);
      assert.ok(r.findings[0]?.message.includes(name), r.findings[0]?.message);
    }
    assert.deepEqual(reports[1]?.assets, [{ id: "tick", path: "sound/tick.m4a" }]);
  });

  test("does not judge what reads a file it may not, and judges the rest", {
    skip: process.getuid?.() === 0,
    timeout: 60_000,
  }, async () => {
    const dir = folder("closed");
    put(dir, "secret.txt", "x");
    chmodSync(join(dir, "secret.txt"), 0);
    await render(dir, DELIVERABLE, 2);
    assert.deepEqual(told(await run(dir, ["length"])), { length: [true] });
    chmodSync(join(dir, DELIVERABLE), 0);
    for (const r of await run(dir, ["length", "blank", "loudness"])) {
      assert.deepEqual(
        r.findings.map((f) => [f.ok, f.subject, f.message]),
        [[null, DELIVERABLE, "cannot be read: permission denied"]],
        r.kind,
      );
    }
    chmodSync(join(dir, DELIVERABLE), 0o600);
    chmodSync(join(dir, "secret.txt"), 0o600);
  });

  /** The onsets findings of one effect on a cue, its file made by `source` (lavfi). */
  async function onsetsOf(
    name: string,
    source: string,
    filter: string,
    sfx: { in?: number; dur?: number; gainDb?: number } = {},
  ) {
    const beats = BEATS();
    const effect = { id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, ...sfx };
    beats.b2 = beat("b2", {
      cues: { land: { t: 0.5 } },
      sfx: [{ ...effect, kind: "action", what: "lands" }],
    });
    const dir = folder(name, theFilm(), beats);
    putCues(dir);
    mkdirSync(join(dir, "sound"), { recursive: true });
    await ffmpeg([...["-f", "lavfi", "-i", source, "-af", filter], join(dir, "sound/tick.wav")]);
    put(dir, "manifest.jsonl", row(dir, "tick", "sound/tick.wav"));
    const [r] = await run(dir, ["onsets"]);
    return r as CheckReport;
  }

  test("fails an effect whose played span holds no sound, naming effect, file and span", {
    timeout: 60_000,
  }, async () => {
    const CLICK = "sine=f=2000:r=48000:d=0.1";
    const cases: [string, string, string, Parameters<typeof onsetsOf>[3], RegExp][] = [
      ["silent", "anullsrc=r=48000:cl=mono:d=0.3", "anull", {}, /from 0 s to its end/],
      ["faint", CLICK, "volume=-85dB", {}, /no sound above -60 dBFS/],
      ["before", CLICK, "adelay=600,apad=whole_dur=1.5", { dur: 0.3 }, /from 0 s to 0.3 s/],
      ["after", CLICK, "adelay=600,apad=whole_dur=1.5", { in: 0.8, dur: 0.3 }, /0.8 s to 1.1 s/],
      ["past", CLICK, "adelay=40", { in: 5 }, /from 5 s to its end/],
      ["muted", CLICK, "adelay=40", { gainDb: -100 }, /cannot be heard: .*gainDb is -100/],
    ];
    for (const [name, source, filter, sfx, said] of cases) {
      const r = await onsetsOf(`quiet-${name}`, source, filter, sfx);
      assert.deepEqual(
        r.findings.map((f) => [f.ok, f.subject]),
        [[false, 'b2 effect "on"']],
        `${name}: ${JSON.stringify(r.findings)}`,
      );
      assert.match(r.findings[0]?.message ?? "", said, name);
      assert.match(r.findings[0]?.message ?? "", /sound\/tick\.wav/, name);
    }
    const [f] = (await onsetsOf("quiet-not", CLICK, "adelay=40", { gainDb: -24 })).findings;
    assert.equal(f?.ok, true, f?.message);
  });

  test("fails an effect timed in what is far under its own file's peak", {
    timeout: 60_000,
  }, async () => {
    // A hit at -18 dBFS and then `after`, an amplitude, to the end; the effect plays 1 s to 1.3 s.
    const hitThen = async (name: string, after: number) => {
      const source = `aevalsrc=if(lt(t\\,0.1)\\,0.125*sin(2*PI*2000*t)\\,${after}*sin(2*PI*5000*t)):d=2:s=48000`;
      return (await onsetsOf(name, source, "anull", { in: 1, dur: 0.3 })).findings[0];
    };
    // -56 dBFS: over the floor, 38 dB under the hit.
    const hiss = await hitThen("timed-in-hiss", 0.0016);
    assert.equal(hiss?.ok, false, hiss?.message);
    assert.match(
      hiss?.message ?? "",
      /3[78]\.\d dB under the file's own peak.*tick\.wav from 1 s to 1\.3 s/,
    );
    // 30 dB under, as far as an approved effect goes: it is timed like any other.
    const tail = await hitThen("timed-in-tail", 0.0039);
    assert.doesNotMatch(tail?.message ?? "", /under the file's own peak/);
  });

  test("fails a file that holds more than one stream of what a check reads", {
    timeout: 120_000,
  }, async () => {
    const dir = folder("streams");
    await render(dir, "film/one.mp4", 2);
    const one = join(dir, "film/one.mp4");
    mkdirSync(join(dir, "film/renders"), { recursive: true });
    // Two sound streams, the second far louder and the one a player plays.
    await ffmpeg([
      ...["-i", one, "-f", "lavfi", "-i", "sine=f=997:r=48000:d=2,volume=17dB"],
      ...["-map", "0:v", "-map", "0:a", "-map", "1:a", "-c:v", "copy", "-c:a", "aac"],
      ...["-disposition:a:0", "0", "-disposition:a:1", "default", join(dir, DELIVERABLE)],
    ]);
    mkdirSync(join(dir, "sound/stems"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=2"],
      ...["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=2", "-map", "0", "-map", "1"],
      ...["-c:a", "flac", "-f", "matroska", join(dir, "sound/stems/voice.wav")],
    ]);
    for (const r of await run(dir, ["loudness", "voice-cuts", "word-cuts"])) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [false],
        `${r.kind}: ${JSON.stringify(r.findings)}`,
      );
      assert.match(r.findings[0]?.message ?? "", /holds 2 sound streams/, r.kind);
    }
    await ffmpeg([
      ...["-i", one, "-map", "0:v", "-map", "0:v", "-map", "0:a", "-c", "copy"],
      join(dir, DELIVERABLE),
    ]);
    for (const r of await run(dir, ["length", "blank", "freeze", "motion", "floors"])) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [false],
        `${r.kind}: ${JSON.stringify(r.findings)}`,
      );
      assert.match(r.findings[0]?.message ?? "", /holds 2 picture streams/, r.kind);
    }
  });

  test("judges no voice cut on a silent stem, and no transition that is all black", {
    timeout: 60_000,
  }, async () => {
    const f = theFilm((x) => {
      x.intendedBlack = [{ from: 1, to: 1.5 }];
      (x.beats[1] as BeatFilm["beats"][number]).transitionIn = {
        kind: "device",
        device: "wipe",
        dur: 0.5,
      } as BeatFilm["beats"][number]["transitionIn"];
    });
    const dir = folder("nothing-there", f);
    mkdirSync(join(dir, "sound/stems"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=2"],
      join(dir, "sound/stems/voice.wav"),
    ]);
    await render(dir, DELIVERABLE, 2);
    const [cuts, fades] = await run(dir, ["voice-cuts", "fade-boxes"]);
    assert.deepEqual(
      cuts?.findings.map((x) => x.ok),
      [null],
    );
    assert.match(cuts?.findings[0]?.message ?? "", /holds no sound above -40 dBFS/);
    assert.deepEqual(
      fades?.findings.map((x) => x.ok),
      [null],
      JSON.stringify(fades),
    );
    assert.match(fades?.findings[0]?.message ?? "", /intended black: none to judge/);
  });

  test("says what to do with a file that was cut short", async () => {
    const dir = folder("cut-short");
    await render(dir, DELIVERABLE, 2);
    const file = join(dir, DELIVERABLE);
    const bytes = readFileSync(file);
    writeFileSync(file, bytes.subarray(0, bytes.length >> 1));
    for (const r of await run(dir, ["length", "loudness"])) {
      assert.equal(r.findings[0]?.ok, false, r.kind);
      assert.match(r.findings[0]?.message ?? "", /render or make it again/, r.kind);
    }
  });

  test("fails sound that stops before the picture, and silence where sound is planned", {
    timeout: 120_000,
  }, async () => {
    const short = folder("short-sound");
    await render(short, DELIVERABLE, 4, { silent: true });
    const silent = join(short, DELIVERABLE);
    const track = (seconds: number, source: string, out: string) =>
      ffmpeg([
        ...["-i", silent, "-f", "lavfi", "-t", String(seconds), "-i", source],
        ...["-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", out],
      ]);
    const tmpFile = `${silent}.new.mp4`;
    await track(1, "sine=f=997:r=48000", tmpFile);
    renameSync(tmpFile, silent);
    const [early] = await run(short, ["loudness"]);
    assert.equal(early?.findings[0]?.ok, false);
    assert.match(
      early?.findings[0]?.message ?? "",
      /the sound stops at 1\.0\d s and the picture at 4/,
    );
    await track(4, "anullsrc=r=48000:cl=stereo", tmpFile);
    renameSync(tmpFile, silent);
    const [none] = await run(short, ["loudness"]);
    assert.equal(none?.findings[0]?.ok, false);
    assert.match(none?.findings[0]?.message ?? "", /holds no sound .* run framevise mix/);
  });

  test("passes quiet peaks at the ceiling only in a film with no voice and no music", {
    timeout: 120_000,
  }, async () => {
    const tap = { id: "tap", at: { t: 0.1 }, asset: "tick", gainDb: 0, kind: "action" as const };
    const judge = async (name: string, music: boolean) => {
      const spec = theFilm((f) => {
        f.timeline = { driver: { kind: "authored" } };
        if (music) f.sound.music = { asset: "tick" };
      });
      const beats = BEATS();
      beats.b1 = beat("b1", { sfx: [{ ...tap, what: "tap" }] });
      const dir = folder(name, spec, beats);
      mkdirSync(join(dir, "film/renders"), { recursive: true });
      // A tick of 10 ms each second: its peaks at the film's ceiling, -2, and very quiet.
      await ffmpeg([
        ...["-f", "lavfi", "-i", `testsrc2=s=${SIZE}:r=30:d=4`, "-f", "lavfi", "-i"],
        "aevalsrc=0.78*sin(2*PI*1000*t)*lt(mod(t\\,1)\\,0.01):s=48000:d=4",
        ...["-c:v", "libx264", "-c:a", "aac", "-b:a", "320k", join(dir, DELIVERABLE)],
      ]);
      return (await run(dir, ["loudness"]))[0]?.findings[0];
    };
    const clicks = await judge("clicks", false);
    assert.equal(clicks?.ok, true, clicks?.message);
    assert.match(clicks?.message ?? "", /as loud as its clicks allow/);
    const scored = await judge("scored", true);
    assert.equal(scored?.ok, false, scored?.message);
  });

  /** Reads the film at `dir` alone, and holds the refusal to its size and the memory to 300 MB. */
  const readAlone = (dir: string) => {
    // A child of its own, so that what the other tests hold is not counted.
    const read = join(import.meta.dirname, "../../src/film/index.ts");
    const code = `
      import(${JSON.stringify(read)}).then(({ readFilm }) => {
        let answer;
        const start = Date.now();
        try { readFilm(${JSON.stringify(dir)}); } catch (e) { answer = JSON.stringify(e.body); }
        const { maxRSS } = process.resourceUsage();
        const ms = Date.now() - start;
        console.log(JSON.stringify({ answer: answer?.length, maxRSS, ms }));
      });
    `;
    const child = spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 30_000 });
    assert.equal(child.status, 0, child.stderr);
    const { answer, maxRSS, ms } = JSON.parse(child.stdout);
    assert.ok(answer < 100_000, `answered ${answer} characters`);
    // Node counts kB, Bun on macOS bytes: no process here holds under 10 MB.
    const bytes = maxRSS > 1e7 ? maxRSS : maxRSS * 1024;
    assert.ok(bytes < 300e6, `held ${Math.round(bytes / 1e6)} MB`);
    return ms as number;
  };

  /** A film with one cue name of 440,000 units and `marks` marks no source emits, read alone. */
  const readHostile = (called: string, name: string, marks: number) => {
    const bad = Array.from({ length: marks }, () => ({ mark: "nope:x" }));
    const long = { ...BEATS(), b1: beat("b1", { cues: { [name]: bad } }) };
    return readAlone(folder(called, theFilm(), long));
  };

  test("refuses a 450 kB film with one very long cue name in under 300 MB", () => {
    readHostile("long-name", "n".repeat(440_000), 600);
  });

  test("refuses one whose long name is all flags in under 2 s", () => {
    const ms = readHostile("flag-name", "\u{1F1E8}\u{1F1F4}".repeat(110_000), 2000);
    assert.ok(ms < 2000, `took ${ms} ms`);
  });

  test("refuses a beat id of 440,000 characters beside 5,000 cues in under 300 MB", () => {
    const f = theFilm((x) => {
      x.beats = [{ id: "s".repeat(440_000), dur: DUR, dir: "x" }];
    });
    const dir = folder("long-beat-id", f, {});
    const cues = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`c${i}`, { t: 0 }]));
    put(dir, "x/beat.json", beat("b1", { cues }));
    readAlone(dir);
  });

  test("holds the judging code to what CHECKS_VERSION was made for", () => {
    const src = join(import.meta.dirname, "../../src");
    const hash = (paths: string[]) => {
      const all = createHash("sha256");
      for (const path of paths) all.update(readFileSync(join(src, path)));
      return all.digest("hex").slice(0, 16);
    };
    assert.equal(
      hash(["checks/capitals.ts", "checks/floors.ts"]),
      FLOORS_SOURCE,
      "floors.ts or capitals.ts changed: put their new hash in FLOORS_SOURCE (checks/run.ts)",
    );
    const judging = [
      ...[
        "checks/continuity.ts",
        "checks/cues.ts",
        "checks/fades.ts",
        "checks/onsets.ts",
        "checks/renders.ts",
      ],
      ...["checks/reading.ts", "checks/report.ts", "checks/run.ts"],
      ...["checks/voice.ts", "checks/words.ts"],
      ...["cues/build.ts", "cues/sources.ts", "cues/voice.ts", "media/measure.ts", "media/mix.ts"],
      ...["film/made.ts", "film/picture.ts", "media/sound.ts", "jobs/hyperframes.ts"],
    ];
    assert.equal(
      hash(judging),
      "81536851885344d1",
      "a file the checks judge by changed: raise RULES (checks/run.ts) if the judging changed, then put the new hash here",
    );
  });

  test("judges by no file time: a file of the film touched after a render changes nothing", async () => {
    const dir = folder("touched");
    await render(dir, DELIVERABLE, 2);
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dir, "beats/b1/beat.json"), later, later);
    assert.deepEqual(told(await run(dir, ["length"])), { length: [true] });
  });

  test("does not judge a render or a stem the record says was made from an older picture", {
    timeout: 60_000,
  }, async () => {
    const whole = folder("old");
    await render(whole, DELIVERABLE, 2);
    mkdirSync(join(whole, "sound/stems"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=2", join(whole, "sound/stems/voice.wav")],
    ]);
    const beats = folder("old-beat");
    await render(beats, "beats/b1/renders/b1-16x9.mp4", DUR);
    const origin = async () => ({ unjudged: "made from an older picture" });
    const kinds = ["length", "blank", "motion", "floors", "loudness", "voice-cuts", "word-cuts"];
    for (const r of await runChecks(readFilm(whole), kinds as CheckKind[], { origin })) {
      assert.deepEqual(
        r.findings.map((f) => [f.ok, f.message]),
        [[null, "made from an older picture"]],
        r.kind,
      );
    }
    const [r] = await runChecks(readFilm(beats), ["length"], { origin });
    assert.deepEqual(
      r?.findings.map((f) => f.ok),
      [null, null],
      JSON.stringify(r),
    );
  });

  test("judges a file framevise did not make with a note that says so", async () => {
    const dir = folder("foreign");
    await render(dir, DELIVERABLE, 2);
    const origin = async (path: string) => ({ note: `framevise did not make ${path}` });
    const [r] = await runChecks(readFilm(dir), ["length"], { origin });
    assert.deepEqual(
      r?.findings.map((f) => [f.ok, f.note]),
      [[true, `framevise did not make ${DELIVERABLE}`]],
    );
  });

  test("does not judge a voice stem shorter or longer than the film", async () => {
    for (const seconds of [1.5, 40]) {
      const dir = folder(`stem-${seconds}`);
      mkdirSync(join(dir, "sound/stems"), { recursive: true });
      await ffmpeg([
        ...["-f", "lavfi", "-i", `sine=f=1000:r=48000:d=${seconds}`],
        join(dir, "sound/stems/voice.wav"),
      ]);
      for (const r of await run(dir, ["voice-cuts", "word-cuts"])) {
        assert.deepEqual(
          r.findings.map((f) => f.ok),
          [null],
          r.kind,
        );
        assert.match(r.findings[0]?.message ?? "", /s long and the film 2\.00 s/);
      }
    }
  });

  test("passes nothing that judged nothing: one beat's cuts, frames with no text, one frame", {
    timeout: 60_000,
  }, async () => {
    const f = theFilm((x) => {
      x.beats.length = 1;
    });
    const dir = folder("one-beat", f, { b1: beat("b1", {}) });
    mkdirSync(join(dir, "sound/stems"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "sine=f=1000:r=48000:d=1", join(dir, "sound/stems/voice.wav")],
    ]);
    await render(dir, DELIVERABLE, 1);
    const by = told(await run(dir, ["voice-cuts", "floors"]));
    assert.deepEqual(by, { "voice-cuts": [null], floors: [null] });
    await render(dir, "film/renders/cue-test-9x16.mp4", 1 / 30, { silent: true });
    await render(dir, DELIVERABLE, 1 / 30, { silent: true });
    const [motion] = await run(dir, ["motion"]);
    assert.deepEqual(
      motion?.findings.map((x) => x.ok),
      [null, null],
      JSON.stringify(motion),
    );
  });

  test("says when there is no share copy, and lists the files it judged", async () => {
    const dir = folder("no-share");
    await render(dir, DELIVERABLE, 2);
    const [r] = await run(dir, ["loudness"]);
    assert.match(r?.findings[0]?.note ?? "", /no share copy.*cue-test-16x9-share\.mp4/);
    // The share copy was looked for, so one that arrives later is seen.
    const share = DELIVERABLE.replace(".mp4", "-share.mp4");
    assert.deepEqual(r?.files, [
      "beats/b1/beat.json",
      "beats/b2/beat.json",
      "film.json",
      share,
      DELIVERABLE,
      "timeline/words.json",
    ]);
  });

  test("judges each beat render, made one after the other", async () => {
    const dir = folder("beat-by-beat");
    for (const beat of ["b1", "b2"]) {
      await render(dir, `beats/${beat}/renders/${beat}-16x9.mp4`, DUR);
    }
    assert.deepEqual(told(await run(dir, ["length"])), { length: [true, true] });
  });

  test("fails a deliverable it cannot read, and one that leads outside the folder", async () => {
    const broken = folder("broken");
    put(broken, DELIVERABLE, "not a video");
    for (const r of await run(broken, ["length", "blank", "loudness"])) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [false],
        r.kind,
      );
    }
    const outside = folder("outside");
    writeFileSync(join(tmp.dir, "elsewhere.mp4"), "x");
    mkdirSync(join(outside, "film/renders"), { recursive: true });
    symlinkSync(join(tmp.dir, "elsewhere.mp4"), join(outside, DELIVERABLE));
    const [r] = await run(outside, ["length"]);
    assert.deepEqual(
      r?.findings.map((f) => [f.ok, f.message]),
      [[false, "resolves outside the film folder"]],
    );
  });
});

describe("what runChecks reads of a film folder", () => {
  test("refuses a hard-linked file by name, and a deliverable past the size limit", {
    timeout: 60_000,
  }, async () => {
    const dir = folder("refused");
    await render(dir, DELIVERABLE, 2);
    const state = await filmState(dir);
    const [big] = await runChecks(readFilm(dir), ["length"], { maxBytes: 100, state });
    assert.equal(big?.findings[0]?.ok, null);
    assert.match(big?.findings[0]?.message ?? "", /larger than 100 bytes, the most a check reads/);
    linkSync(join(dir, DELIVERABLE), join(tmp.dir, "another-name.mp4"));
    const [linked] = await run(dir, ["length"]);
    assert.equal(linked?.findings[0]?.ok, false);
    assert.match(linked?.findings[0]?.message ?? "", /has other hard links/);
  });

  test("judges nothing of a film too large to read", async () => {
    const dir = folder("too-large");
    put(dir, "footage.mov", "x");
    truncateSync(join(dir, "footage.mov"), 9 * 2 ** 30);
    for (const r of await run(dir)) {
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [null],
        r.kind,
      );
      assert.match(r.findings[0]?.message ?? "", /more than 8 GiB, the most a check reads/);
      assert.equal(r.ok, false);
    }
  });

  test("reads no manifest past its size limit", async () => {
    const dir = folder("long-manifest", theFilm(), {
      ...BEATS(),
      b2: beat("b2", {
        sfx: [{ id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, kind: "action", what: "x" }],
      } as Parameters<typeof beat>[1]),
    });
    putCues(dir);
    put(dir, "manifest.jsonl", "");
    truncateSync(join(dir, "manifest.jsonl"), MANIFEST_MAX_BYTES + 1);
    const [r] = await run(dir, ["onsets"]);
    assert.equal(r?.findings[0]?.ok, false);
    assert.match(r?.findings[0]?.message ?? "", /manifest\.jsonl is larger than 16 MiB/);
  });
});

test("does not decode an effect longer than its limit into memory", {
  timeout: 60_000,
}, async () => {
  const dir = folder("long-effect", theFilm(), {
    ...BEATS(),
    b2: beat("b2", {
      sfx: [{ id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, kind: "action", what: "x" }],
    } as Parameters<typeof beat>[1]),
  });
  putCues(dir);
  mkdirSync(join(dir, "sound"));
  const long = ["-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "601"];
  await ffmpeg([...long, join(dir, "sound/tick.wav")]);
  put(dir, "manifest.jsonl", row(dir, "tick", "sound/tick.wav"));
  const [r] = await run(dir, ["onsets"]);
  assert.equal(r?.findings[0]?.ok, null);
  assert.match(r?.findings[0]?.message ?? "", /longer than 600 s, the most a check times/);
});
