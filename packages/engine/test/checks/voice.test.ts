import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkVoiceCuts } from "../../src/checks/voice.ts";
import { type Exec, localExec } from "../../src/media/exec.ts";
import { quietest } from "../../src/media/measure.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, placedStem, scratch, speech } from "../media/fixtures.ts";

const tmp = scratch("fv-voice-cuts-");
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);

/** 3 s of voice: words at 0.2-0.6, 1.0-1.4 and 2.0-2.6 s. */
const voice = (name: string, floorDbfs?: number) =>
  speech(at(name), {
    seconds: 3,
    words: [
      [0.2, 0.6],
      [1.0, 1.4],
      [2.0, 2.6],
    ],
    ...(floorDbfs === undefined ? {} : { floorDbfs }),
  });

const verdicts = (r: Awaited<ReturnType<typeof checkVoiceCuts>>) =>
  r.findings.map((f) => [f.subject, f.ok]);

// Each test runs ffmpeg a few times: well under bun's 5 s default alone, but not under heavy
// machine load, so each carries its own 60 s timeout.
describe("checkVoiceCuts", () => {
  test("passes cuts between words, one finding per beat boundary", {
    timeout: 60_000,
  }, async () => {
    const r = await checkVoiceCuts({
      film: beatFilm({ a: 0.8, b: 1, c: 1.2 }),
      stem: await voice("between.wav"),
    });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.800 s", true],
      ["cut into c at 1.800 s", true],
    ]);
    assert.match(
      r.findings[0]?.message ?? "",
      /loudest -inf dBFS \(10 ms RMS within ± 50 ms; at most -40 dBFS\)$/,
    );
    assert.equal(r.ok, true);
  });

  test("fails a cut inside a word, naming the beat it opens and its time", {
    timeout: 60_000,
  }, async () => {
    const r = await checkVoiceCuts({
      film: beatFilm({ a: 0.8, b: 0.4, c: 1.8 }),
      stem: await voice("inside.wav"),
    });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.800 s", true],
      ["cut into c at 1.200 s", false],
    ]);
    assert.match(r.findings[1]?.message ?? "", /loudest -13\.\d dBFS/);
    assert.equal(r.ok, false);
  });

  test("fails a cut 40 ms off a word, inside its window, and passes one 70 ms off", {
    timeout: 60_000,
  }, async () => {
    const stem = await voice("edges.wav");
    // 0.64 s: 40 ms after the first word ends; 1.93 s: 70 ms before the third starts.
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.64, b: 1.29, c: 1.07 }), stem });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.640 s", false],
      ["cut into c at 1.930 s", true],
    ]);
  });

  test("passes cuts in a room tone of -50 dBFS, and fails them in one of -35", {
    timeout: 60_000,
  }, async () => {
    const film = beatFilm({ a: 0.8, b: 1, c: 1.2 });
    const quiet = await checkVoiceCuts({ film, stem: await voice("room-50.wav", -50) });
    assert.equal(quiet.ok, true);
    const loud = await checkVoiceCuts({ film, stem: await voice("room-35.wav", -35) });
    assert.deepEqual(verdicts(loud), [
      ["cut into b at 0.800 s", false],
      ["cut into c at 1.800 s", false],
    ]);
  });

  // Lab round 7 § 3 as the engine's mix makes it: a slice placed from its beat's start that runs
  // past the beat's end carries its word across the cut.
  test("fails a cut that a slice runs past, its word sounding across it, as the mix places it", {
    timeout: 60_000,
  }, async () => {
    const take = await voice("take.wav");
    /** Beat a (1.2 s) plays the take from 0 s at 0.1 s; beat b plays 2.0-2.6 s at 0.5 s. */
    const film = (aEnd: number) => {
      const f = beatFilm({ a: 1.2, b: 1.3 });
      const slices: [number, number][] = [
        [0, aEnd],
        [2.0, 2.6],
      ];
      const ats = [0.1, 0.5];
      return {
        ...f,
        beats: f.beats.map((b, i) => ({
          ...b,
          voice: { slice: slices[i] as [number, number], at: ats[i] as number },
        })),
      };
    };
    // The slice to 0.9 s ends at 1.0 s, before the cut at 1.2 s; the one to 1.5 s plays the
    // take's 1.0-1.4 s word at 1.1-1.5 s, across it.
    const fits = film(0.9);
    const over = film(1.5);
    const fitting = await checkVoiceCuts({
      film: fits,
      stem: await placedStem(fits, take, at("fits.wav")),
    });
    assert.deepEqual(verdicts(fitting), [["cut into b at 1.200 s", true]]);
    const overrun = await checkVoiceCuts({
      film: over,
      stem: await placedStem(over, take, at("over.wav")),
    });
    assert.deepEqual(verdicts(overrun), [["cut into b at 1.200 s", false]]);
  });

  test("reads only a voice stem: a file with a picture is not judged", {
    timeout: 60_000,
  }, async () => {
    const render = at("render.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "color=c=gray:s=64x36:r=30:d=3", "-i", await voice("mix.wav")],
      ...["-c:v", "libx264", "-c:a", "aac", "-shortest", render],
    ]);
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.8, b: 0.4, c: 1.8 }), stem: render });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[null, "has a picture: a render, not the voice stem, which is all the check reads"]],
    );
    assert.equal(r.ok, false);
  });

  test("does not judge a file with no sound, and is not ok", { timeout: 60_000 }, async () => {
    const silent = at("silent.srt");
    writeFileSync(silent, "1\n00:00:00,000 --> 00:00:01,000\nNo sound here.\n");
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.5, b: 0.5 }), stem: silent });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[null, "has no sound"]],
    );
    assert.equal(r.ok, false);
  });

  test("rejects a missing stem, even for a film with no cut", { timeout: 60_000 }, async () => {
    await assert.rejects(
      checkVoiceCuts({ film: beatFilm({ a: 3 }), stem: at("absent.wav") }),
      /ffprobe failed/,
    );
  });

  test("is not ok when a cut is left unjudged, though none failed", {
    timeout: 60_000,
  }, async () => {
    const r = await checkVoiceCuts({
      film: beatFilm({ a: 0.8, b: 2.7, c: 0.5 }),
      stem: await voice("unjudged.wav"),
    });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.800 s", true],
      ["cut into c at 3.500 s", null],
    ]);
    assert.equal(r.ok, false);
  });

  test("judges an mp3 stem with cover art", { timeout: 60_000 }, async () => {
    const cover = at("cover.png");
    await ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", cover]);
    const stem = at("art.mp3");
    await ffmpeg([
      ...["-i", await voice("art.wav"), "-i", cover, "-map", "0:a", "-map", "1:v"],
      ...["-c:a", "libmp3lame", "-c:v", "copy", "-disposition:v", "attached_pic", stem],
    ]);
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.8, b: 1, c: 1.2 }), stem });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.800 s", true],
      ["cut into c at 1.800 s", true],
    ]);
    assert.equal(r.ok, true);
  });

  test("probes the stem once, however many cuts it has", { timeout: 60_000 }, async () => {
    let probes = 0;
    const exec: Exec = (argv, options) => {
      if (argv[0] === "ffprobe") probes++;
      return localExec(argv, options);
    };
    const film = beatFilm({ a: 0.8, b: 1, c: 1.2 });
    const r = await checkVoiceCuts({ film, stem: await voice("once.wav") }, exec);
    assert.equal(r.findings.length, 2);
    assert.equal(probes, 1);
  });

  test("does not judge a cut past the stem's end, and still judges the others", {
    timeout: 60_000,
  }, async () => {
    // Cuts at 2.2 s (inside the third word), 3.5 s (past the 3 s stem) and 0.8 s first.
    const r = await checkVoiceCuts({
      film: beatFilm({ a: 0.8, b: 1.4, c: 1.3, d: 0.5 }),
      stem: await voice("short.wav"),
    });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok]),
      [
        ["cut into b at 0.800 s", true],
        ["cut into c at 2.200 s", false],
        ["cut into d at 3.500 s", null],
      ],
    );
    assert.match(r.findings[2]?.message ?? "", /past the end of the voice stem \(3\.000 s\)$/);
  });

  test("says a stem states no duration, instead of a cut past its end", {
    timeout: 60_000,
  }, async () => {
    const args = ["-v", "error", "-i", await voice("piped-src.wav"), "-f", "flac", "pipe:1"];
    const stem = at("piped.flac");
    writeFileSync(stem, execFileSync("ffmpeg", args, { timeout: 30_000 }));
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.8, b: 2.2 }), stem });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[null, `${stem}: states no duration`]],
    );
    assert.equal(r.ok, false);
  });

  test("passes a film of one beat, saying it has no cut", { timeout: 60_000 }, async () => {
    const r = await checkVoiceCuts({ film: beatFilm({ a: 3 }), stem: await voice("one.wav") });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[true, "one beat: no cut to judge"]],
    );
    assert.equal(r.ok, true);
  });

  test("a cut snapped to `quietest` passes where the cut asked for failed", {
    timeout: 60_000,
  }, async () => {
    const stem = await voice("snap.wav");
    const failed = await checkVoiceCuts({ film: beatFilm({ a: 1.3, b: 1.7 }), stem });
    assert.equal(failed.ok, false);
    const snap = await quietest(stem, { at: 1.3, within: 0.5 });
    const r = await checkVoiceCuts({ film: beatFilm({ a: snap.at, b: 3 - snap.at }), stem });
    assert.equal(r.ok, true, `${snap.at} s: ${r.findings[0]?.message}`);
    assert.ok(snap.at > 1.4 && snap.at < 1.5, `snapped to ${snap.at}`);
  });
});
