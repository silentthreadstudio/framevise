/**
 * Film gates over files that must not be approved as they stand, or that a late answer could let
 * through. Usage: bun odd.ts <step> <root>
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";
import { video } from "./video.ts";

const [step = "", root = ""] = process.argv.slice(2);
const home = join(root, "home");
const dir = (film: string) => join(root, "films", film);
const render = (film: string, format: string) =>
  join(dir(film), `film/renders/${film}-${format}.mp4`);
const WIDE = { w: 640, h: 360 };
const TALL = { w: 360, h: 640 };

/** 16x9 is not what film.json says, or is, and 9x16 is half written. All silent. */
const HELD = {
  "shape-held": { w: 640, h: 640, frames: 90 },
  "rate-held": { ...WIDE, fps: 25, frames: 75 },
  "good-held": { ...WIDE, frames: 90 },
};
/** One format each. The first three cannot be stepped exactly. */
const ODD = ["offset", "noedit", "trim", "uneven", "vfrgap", "swap"];

const ffmpeg = (args: string[]) => {
  const made = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });
  if (made.status !== 0) throw new Error(`ffmpeg ${args.join(" ")}`);
};
const shape = (id: string, formats: string[]) => {
  const fixture = "../../../../../spec/test/fixtures/valid/beat-film/film.json";
  const film = JSON.parse(readFileSync(join(import.meta.dirname, fixture), "utf8"));
  const kept = Object.fromEntries(formats.map((f) => [f, film.formats[f]]));
  mkdirSync(join(dir(id), "film/renders"), { recursive: true });
  writeFileSync(join(dir(id), "film.json"), JSON.stringify({ ...film, id, formats: kept }));
};

if (step === "make") {
  for (const [id, wide] of Object.entries(HELD)) {
    shape(id, ["16x9", "9x16"]);
    video(render(id, "16x9"), { ...wide, tone: 0 });
    const tall = render(id, "9x16");
    video(tall, { ...TALL, frames: 90, tone: 0 });
    copyFileSync(tall, `${tall}.whole`);
    truncateSync(tall, Math.floor(statSync(tall).size / 2));
  }
  for (const id of ODD) shape(id, ["16x9"]);
  const plain = join(root, "plain.mp4");
  video(plain, { ...WIDE, frames: 120 });
  const again = (id: string, before: string[], after: string[]) =>
    ffmpeg([...before, "-i", plain, ...after, render(id, "16x9")]);
  // The first frame at 0.5 s.
  again("offset", [], ["-c", "copy", "-output_ts_offset", "0.5"]);
  // B frames and no edit list.
  again("noedit", [], ["-c:v", "libx264", "-bf", "3", "-use_editlist", "0"]);
  // A stream copy cut from the middle.
  again("trim", ["-ss", "1.5"], ["-t", "1.5", "-c", "copy"]);
  // An odd number of frames, the last one on time: the average is the film's rate exactly.
  const odd = join(root, "odd.mp4");
  video(odd, { ...WIDE, frames: 121 });
  const jitter = "settb=1/90000,setpts=(N+0.3*mod(N\\,2))*3000";
  const times = ["-enc_time_base", "1/90000", "-video_track_timescale", "90000"];
  ffmpeg([
    ...["-i", odd, "-vf", jitter, "-fps_mode", "passthrough", ...times, "-c:v", "libx264"],
    render("uneven", "16x9"),
  ]);
  // Far from even, with the same average: one second at 60, then three at 20. Counted by the rate,
  // frame 30 would be said over picture 60.
  const gap = "settb=1/90000,setpts=if(lt(N\\,60)\\,N*1500\\,90000+(N-60)*4631)";
  ffmpeg([
    ...["-i", plain, "-vf", gap, "-fps_mode", "passthrough", ...times, "-c:v", "libx264"],
    render("vfrgap", "16x9"),
  ]);
  copyFileSync(plain, render("swap", "16x9"));
  writeRegistry(
    [...Object.keys(HELD), ...ODD].map((id) => ({
      dir: dir(id),
      // Imported films: their film step lists no file, so the app finds the renders by name, as
      // they lie now, half written too.
      definition: {
        mode: "lab" as const,
        stages: [
          {
            id: "film",
            agent: "a",
            skill: "s",
            refs: [],
            expects: [],
            allowedJobs: [],
            gate: "film",
          },
        ],
      },
    })),
    home,
  );
  process.exit(0);
}
if (step === "gates") {
  const engine = await connect({ home });
  for (const film of [...Object.keys(HELD), ...ODD]) {
    const sub = await engine.submit({ film: dir(film), step: "film" });
    if (!sub.ok) throw new Error(JSON.stringify(sub));
    await engine.gateOpen({ film: dir(film), stage: "film" });
  }
}
// The second format is finished.
if (step.startsWith("whole:")) {
  const tall = render(step.slice("whole:".length), "9x16");
  mkdirSync(dirname(tall), { recursive: true });
  copyFileSync(`${tall}.whole`, tall);
}
process.exit(0);
