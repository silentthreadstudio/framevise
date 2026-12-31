/**
 * Invented films for the bench: named scenes, the four shapes, sound parts kept beside each video as
 * a mix leaves them, takes, and notes with and without a time.
 * Usage: bun bench-films.ts <step> <root>
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const FPS = 30;
export const SECONDS = 30;
/** Each declared size, and the smaller one rendered, to keep the fixtures quick to make. */
const SHAPES = {
  "16x9": [1920, 1080, 960, 540],
  "9x16": [1080, 1920, 540, 960],
  "1x1": [1080, 1080, 720, 720],
  "4x5": [1080, 1350, 648, 810],
} as const;
type Format = keyof typeof SHAPES;
const FORMATS = Object.keys(SHAPES) as Format[];
const TAKE_FORMATS: Format[] = ["4x5"];
export const SCENES: [string, string, number][] = [
  ["b1-late", "Running late", 3.5],
  ["b2-meeting", "The meeting", 3],
  ["b3-taxi", "The taxi", 3],
  ["b4-table", "The table", 3],
  ["b5-flowers", "The flowers", 4],
  ["b6-done", "Four done", 4],
  ["b7-mum", "Mum", 3.5],
  ["b8-call", "Call her", 6],
];

const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../../../spec/test/fixtures/valid/beat-film/film.json"),
    "utf8",
  ),
);

function filmJson(id: string, formats: readonly Format[], scenes: typeof SCENES, title: string) {
  const like = fixture.formats["16x9"];
  const sized = (format: Format) => {
    const [w, h] = SHAPES[format];
    const box = { x: 40, y: 40, w: w - 80, h: h - 80 };
    return { ...like, w, h, safe: { title: box, action: box, captions: box } };
  };
  const { timeline: _, beats: __, sound, ...rest } = fixture;
  return {
    ...rest,
    id,
    title,
    fps: FPS,
    formats: Object.fromEntries(formats.map((f) => [f, sized(f)])),
    beats: scenes.map(([beat, name, dur]) => ({
      id: beat,
      title: name,
      dur,
      dir: `beats/${beat}/`,
      edges: { first: "free", last: "free" },
    })),
    sound: { mix: sound.mix },
  };
}

function ffmpeg(args: string[]) {
  const made = spawnSync("ffmpeg", ["-loglevel", "error", "-nostdin", "-y", ...args], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (made.status !== 0) throw new Error(`ffmpeg ${made.status}`);
}

/** Bursts of a tone, so that each lane has a shape of its own. */
const SOUND = {
  voice: "0.6*sin(2*PI*220*T)*gt(sin(2*PI*T/3.7),0.2)*(0.4+0.6*abs(sin(2*PI*T*2.3)))",
  music: "0.3*sin(2*PI*330*T)*(0.35+0.65*abs(sin(2*PI*T/11)))*(0.7+0.3*abs(sin(2*PI*T*1.7)))",
  effects: "0.5*sin(2*PI*880*T)*exp(-6*mod(T+0.4,2.9))",
};
const PARTS = Object.keys(SOUND) as (keyof typeof SOUND)[];

/** A video and, unless `silent`, the three parts its mix would have kept. */
function render(film: string, path: string, format: Format, seconds: number, shift = 0): string[] {
  const [, , w, h] = SHAPES[format];
  const parts = PARTS.map((part) => `.fv/sound/${path.replace(/\.mp4$/, "")}/${part}.wav`);
  PARTS.forEach((part, i) => {
    const wave = SOUND[part].replaceAll("T", `(t+${shift})`);
    ffmpeg([
      ...["-f", "lavfi", "-i", `aevalsrc='${wave}':s=8000:d=${seconds}`],
      at(film, parts[i] as string),
    ]);
  });
  const size = Math.round(Math.min(w, h) * 0.3);
  ffmpeg([
    ...["-f", "lavfi", "-i", `gradients=s=${w}x${h}:c0=0x123b2c:c1=0x3a1a45:r=${FPS}:speed=0.01`],
    ...["-f", "lavfi", "-i", `color=0xefe7d5:s=${size}x${size}:r=${FPS}`],
    ...PARTS.flatMap((_, i) => ["-i", at(film, parts[i] as string)]),
    "-filter_complex",
    `[0:v][1:v]overlay=x='(W-w)/2+(W-w)/3*sin(t/2)':y='(H-h)/2+(H-h)/4*cos(t/3)'[v];[2:a][3:a][4:a]amix=inputs=3[a]`,
    ...["-map", "[v]", "-map", "[a]", "-t", String(seconds)],
    ...["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "15"],
    ...["-c:a", "aac", "-movflags", "+faststart", at(film, path)],
  ]);
  return [path, ...parts];
}

const FILMS = {
  kite: { gate: "film", formats: FORMATS },
  takes: { gate: "animatic", formats: TAKE_FORMATS },
  hardest: { gate: "beat", formats: ["4x5"] as Format[] },
} as const;
const EXPECTS = { beat: ["beats/"], animatic: ["film/animatic/"], film: ["film/renders/"] };

// An imported film's film step lists no file: the app finds its renders by name, as they lie,
// broken ones too. A new film's are listed by the engine, and only as framevise made them.
const imported = step === "make-imported";

if (step === "make" || imported) {
  writeFileSync(at("kite", "film.json"), JSON.stringify(filmJson("kite", FORMATS, SCENES, "Kite")));
  const made = FORMATS.flatMap((f) => render("kite", `film/renders/kite-${f}.mp4`, f, SECONDS));
  recordMade(home, "kite", dir("kite"), made);

  writeFileSync(
    at("takes", "film.json"),
    JSON.stringify(filmJson("takes", TAKE_FORMATS, SCENES, "Takes")),
  );
  for (const [beat] of SCENES) {
    writeFileSync(at("takes", `beats/${beat}/4x5.html`), "<html></html>");
    const roots = { "4x5": `beats/${beat}/4x5.html` };
    const json = { id: beat, triggers: {}, cues: {}, sfx: [], roots };
    writeFileSync(at("takes", `beats/${beat}/beat.json`), JSON.stringify(json));
  }
  const takes = ["brisk", "breath", "low"].flatMap((take, i) =>
    render("takes", `film/animatic/${take}-4x5.mp4`, "4x5", SECONDS, i * 0.9),
  );
  recordMade(home, "takes", dir("takes"), takes);

  // The hardest scene is the second of three: its render starts 3 s into the film.
  const some = SCENES.slice(3, 6);
  writeFileSync(
    at("hardest", "film.json"),
    JSON.stringify(filmJson("hardest", ["4x5"], some, "Hardest")),
  );
  writeFileSync(at("hardest", "beats/b5-flowers/beat.json"), "{}");
  const beat = render("hardest", "beats/b5-flowers/renders/b5-flowers-4x5.mp4", "4x5", 4);
  recordMade(home, "hardest", dir("hardest"), beat);

  writeRegistry(
    Object.entries(FILMS).map(([id, { gate }]) => ({
      dir: dir(id),
      definition: {
        mode: imported && gate === "film" ? ("lab" as const) : ("film" as const),
        stages: [
          {
            id: gate,
            agent: "a",
            skill: "s",
            refs: [],
            expects: imported && gate === "film" ? [] : EXPECTS[gate],
            allowedJobs: [],
            gate,
          },
        ],
      },
    })),
    home,
  );
}

if (step === "gates") {
  const engine = await connect({ home });
  for (const [film, { gate }] of Object.entries(FILMS)) {
    const options =
      gate === "animatic"
        ? [
            { id: "brisk", line: "Quick and bright. Every errand sounds easy." },
            { id: "breath", line: "The same voice, slower after the fourth errand." },
            { id: "low", line: "Nearly a whisper, all the way through." },
          ]
        : undefined;
    const sent = await engine.submit({
      film: dir(film),
      step: gate,
      ...(options ? { options } : {}),
    });
    if (!sent.ok) throw new Error(`${film}: ${JSON.stringify(sent)}`);
    await engine.gateOpen({ film: dir(film), stage: gate });
  }
}

/** The agent's line on the first note, as `note ready` leaves it. */
if (step === "ready") {
  const engine = await connect({ home });
  await engine.noteReady({
    film: dir("kite"),
    note_id: readFileSync(join(root, "note"), "utf8"),
    fix: "film/renders/kite-16x9.mp4",
    say: "The stems now grow out of the line.",
  });
}
process.exit(0);
