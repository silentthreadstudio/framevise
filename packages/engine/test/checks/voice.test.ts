import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { checkVoiceCuts } from "../../src/checks/voice.ts";
import { quietest } from "../../src/media/measure.ts";
import { beatFilm, ffmpeg, scratch, speech } from "../media/fixtures.ts";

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
      file: await voice("between.wav"),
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
      file: await voice("inside.wav"),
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
    const file = await voice("edges.wav");
    // 0.64 s: 40 ms after the first word ends; 1.93 s: 70 ms before the third starts.
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.64, b: 1.29, c: 1.07 }), file });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.640 s", false],
      ["cut into c at 1.930 s", true],
    ]);
  });

  test("passes cuts in a room tone of -50 dBFS, and fails them in one of -35", {
    timeout: 60_000,
  }, async () => {
    const film = beatFilm({ a: 0.8, b: 1, c: 1.2 });
    const quiet = await checkVoiceCuts({ film, file: await voice("room-50.wav", -50) });
    assert.equal(quiet.ok, true);
    const loud = await checkVoiceCuts({ film, file: await voice("room-35.wav", -35) });
    assert.deepEqual(verdicts(loud), [
      ["cut into b at 0.800 s", false],
      ["cut into c at 1.800 s", false],
    ]);
  });

  test("reads the sound of a mix in a film file", { timeout: 60_000 }, async () => {
    const wavFile = await voice("mix.wav");
    const film = at("mix.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "color=c=gray:s=64x36:r=30:d=3", "-i", wavFile],
      ...["-c:v", "libx264", "-c:a", "aac", "-shortest", film],
    ]);
    const r = await checkVoiceCuts({ film: beatFilm({ a: 0.8, b: 0.4, c: 1.8 }), file: film });
    assert.deepEqual(verdicts(r), [
      ["cut into b at 0.800 s", true],
      ["cut into c at 1.200 s", false],
    ]);
  });

  test("does not judge a film of one beat", { timeout: 60_000 }, async () => {
    const r = await checkVoiceCuts({ film: beatFilm({ a: 3 }), file: await voice("one.wav") });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[null, "one beat: no cut to judge"]],
    );
    assert.equal(r.ok, true);
  });

  test("a cut snapped to `quietest` passes where the cut asked for failed", {
    timeout: 60_000,
  }, async () => {
    const file = await voice("snap.wav");
    const failed = await checkVoiceCuts({ film: beatFilm({ a: 1.3, b: 1.7 }), file });
    assert.equal(failed.ok, false);
    const snap = await quietest(file, { at: 1.3, within: 0.5 });
    const r = await checkVoiceCuts({ film: beatFilm({ a: snap.at, b: 3 - snap.at }), file });
    assert.equal(r.ok, true, `${snap.at} s: ${r.findings[0]?.message}`);
    assert.ok(snap.at > 1.4 && snap.at < 1.5, `snapped to ${snap.at}`);
  });
});
