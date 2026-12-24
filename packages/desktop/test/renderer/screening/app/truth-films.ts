/**
 * Films whose every frame says its own number in 12 black or white bars, so that a picture on screen
 * can be read back. Usage: bun truth-films.ts <step> <root>
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect, writeRegistry } from "@framevise/engine/client";
import { recordMade } from "./made.ts";

const [step = "", root = ""] = process.argv.slice(2);
const home = join(root, "home");
const dir = (film: string) => join(root, "films", film);
const at = (film: string, path: string) => {
  const full = join(dir(film), path);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};
const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../../../spec/test/fixtures/valid/beat-film/film.json"),
    "utf8",
  ),
);

/** Odd lengths, one far shorter than the distance between two pictures. */
const DURS = [1.45, 0.2, 1.73, 2.02, 0.07, 3.45, 1.98, 0.35];
const SIZES = {
  "16x9": [1920, 1080, 640, 360],
  "9x16": [1080, 1920, 360, 640],
} as const;
type Format = keyof typeof SIZES;
/** At 24 a tenth of a second is no frame's own time; the second film has a format to lose. */
const FILMS: Record<string, { fps: number; formats: Format[] }> = {
  f24: { fps: 24, formats: ["16x9"] },
  f30: { fps: 30, formats: ["16x9", "9x16"] },
};
const TALL = "film/renders/f30-9x16.mp4";

function render(film: string, path: string, format: Format, fps: number) {
  const [, , w, h] = SIZES[format];
  const frames = Math.round(DURS.reduce((a, b) => a + b, 0) * fps);
  const lum = "255*mod(floor(N/pow(2\\,floor(X*12/W)))\\,2)";
  const half = String(Math.round(fps / 2));
  const made = spawnSync(
    "ffmpeg",
    [
      ...["-loglevel", "error", "-nostdin", "-y", "-f", "lavfi"],
      ...["-i", `color=c=gray:s=${w}x${h}:r=${fps}`],
      ...["-vf", `format=gray,geq=lum=${lum},format=yuv420p`, "-frames:v", String(frames)],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-g", half, "-keyint_min", half],
      ...["-sc_threshold", "0", "-movflags", "+faststart", at(film, path)],
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (made.status !== 0) throw new Error(`ffmpeg ${made.status}`);
  return path;
}

function filmJson(id: string, formats: Format[], fps: number) {
  const like = fixture.formats["16x9"];
  const sized = (format: Format) => {
    const [w, h] = SIZES[format];
    const box = { x: 40, y: 40, w: w - 80, h: h - 80 };
    return { ...like, w, h, safe: { title: box, action: box, captions: box } };
  };
  const { timeline: _, beats: __, sound, ...rest } = fixture;
  return {
    ...rest,
    id,
    title: id,
    fps,
    formats: Object.fromEntries(formats.map((f) => [f, sized(f)])),
    beats: DURS.map((dur, i) => ({
      id: `s${i}`,
      title: `Scene ${i}`,
      dur,
      dir: `beats/s${i}/`,
      edges: { first: "free", last: "free" },
    })),
    sound: { mix: sound.mix },
  };
}

if (step === "make") {
  for (const [id, { fps, formats }] of Object.entries(FILMS)) {
    writeFileSync(at(id, "film.json"), JSON.stringify(filmJson(id, formats, fps)));
    const made = formats.map((f) => render(id, `film/renders/${id}-${f}.mp4`, f, fps));
    recordMade(home, id, dir(id), made);
  }
  writeRegistry(
    Object.keys(FILMS).map((id) => ({
      dir: dir(id),
      definition: {
        mode: "film" as const,
        stages: [
          {
            id: "film",
            agent: "a",
            skill: "s",
            refs: [],
            expects: ["film/renders/"],
            allowedJobs: [],
            gate: "film" as const,
          },
        ],
      },
    })),
    home,
  );
}
if (step === "gates") {
  const engine = await connect({ home });
  for (const film of Object.keys(FILMS)) {
    const sent = await engine.submit({ film: dir(film), step: "film" });
    if (!sent.ok) throw new Error(`${film}: ${JSON.stringify(sent)}`);
    await engine.gateOpen({ film: dir(film), stage: "film" });
  }
}
/** The tall video of the second film is taken away. */
if (step === "notall") rmSync(at("f30", TALL));
process.exit(0);
