/** What the room reads from real files about where their frames are. Needs ffmpeg. */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../../../src/renderer/features/screening/mp4.ts";

const has = spawnSync("ffmpeg", ["-version"]).status === 0;
const dir = mkdtempSync(join(tmpdir(), "fv-probe-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ffmpeg = (name: string, args: string[]) => {
  const path = join(dir, `${name}.mp4`);
  const made = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args, path]);
  if (made.status !== 0) throw new Error(`${name}: ${made.stderr}`);
  return path;
};
const made = (name: string, extra: string[] = [], filter?: string) =>
  ffmpeg(name, [
    ...["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=30:duration=4"],
    ...(filter ? ["-vf", filter] : []),
    ...["-c:v", "libx264", "-preset", "veryfast", "-bf", "3", "-g", "300", ...extra],
  ]);
const read = async (path: string) => {
  const bytes = readFileSync(path);
  return probe(async (from, to) => new Uint8Array(bytes.subarray(from, to)), bytes.length);
};

describe.skipIf(!has)("where a file's frames are", () => {
  test("B frames with their usual edit list are exact", async () => {
    expect(await read(made("plain"))).toMatchObject({
      frames: 120,
      exact: true,
      variable: false,
    });
    expect(await read(made("negative", ["-movflags", "+negative_cts_offsets"]))).toMatchObject({
      exact: true,
    });
  });

  test("a first frame at 0.5 s is not", async () => {
    expect(await read(made("late", ["-output_ts_offset", "0.5"]))).toMatchObject({ exact: false });
  });

  test("B frames with no edit list are not", async () => {
    expect(await read(made("bare", ["-use_editlist", "0"]))).toMatchObject({ exact: false });
  });

  test("a stream copy cut from the middle is not", async () => {
    const whole = made("whole");
    const cut = ffmpeg("cut", ["-ss", "1.5", "-i", whole, "-t", "1.5", "-c", "copy"]);
    expect(await read(cut)).toMatchObject({ exact: false });
  });

  test("frames of uneven length are said", async () => {
    const uneven = made(
      "uneven",
      ["-fps_mode", "passthrough", "-enc_time_base", "1/90000", "-video_track_timescale", "90000"],
      "settb=1/90000,setpts=(N+0.3*mod(N\\,2))*3000",
    );
    expect(await read(uneven)).toMatchObject({ variable: true, exact: true });
  });
});
