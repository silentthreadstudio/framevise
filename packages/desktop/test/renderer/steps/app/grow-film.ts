/**
 * An invented film of nine scenes that is still being made: grey sketches, and the scenes that are
 * finished in their place. A scenario says which scene comes next; then there is a new video.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RoomHelper, RoomWork, Sheet } from "@framevise/spec";
import { BITS } from "./clips.ts";
import { baker, dough, type Film, film, street } from "./film.ts";

type Growing = NonNullable<RoomWork["growing"]>;
type Scene = Growing["scenes"][number];

/** What the team does: these are ready now, and these are being made, each by one of them. */
export interface Turn {
  ready?: number[];
  making?: Record<number, string>;
  again?: Record<number, string>;
}

const FPS = 30;
const SCENES: [title: string, seconds: number, colours: [ground: number, thing: number]][] = [
  ["Friday", 2, [0x24406e, 0xf2d9a8]],
  ["Flour", 3, [0xb5553a, 0xf7efe2]],
  ["First fold", 3, [0xa9d4bd, 0x1d2b44]],
  ["It sleeps", 3, [0x1b1f4b, 0xe9b44c]],
  ["Alarm", 2, [0xd98324, 0x2a1a12]],
  ["Oven on", 4, [0x3a1420, 0xff8c42]],
  ["The crust", 3, [0xe4c590, 0x7a3b1d]],
  ["Street", 2, [0x2c5f5d, 0xf6e7c1]],
  ["Sunday", 2, [0xf0e6d6, 0xc0392b]],
];
const SECONDS = SCENES.reduce((sum, [, seconds]) => sum + seconds, 0);
const starts = SCENES.map((_, i) => SCENES.slice(0, i).reduce((sum, [, s]) => sum + s, 0));
const PAPER: [number, number] = [0xd4d4d4, 0x3c3c3c];

const HELPERS: RoomHelper[] = [
  { id: "h-move", agent: "fv-animator", task: "Makes the scenes move" },
  { id: "h-draw", agent: "fv-art-director", task: "Draws the next scene" },
].map((one) => ({ ...one, since: "2026-12-20T20:00:00.000Z", state: "working" }));

const parts = (colour: number) => [(colour >> 16) & 255, (colour >> 8) & 255, colour & 255];

/** One picture, half the film's size: a loaf that moves, as lines on paper or in its colours. */
function draw(frame: number, [W, H]: [number, number], made: readonly number[]): Uint8Array {
  const t = frame / FPS;
  const scene = starts.findLastIndex((from) => t >= from);
  const [, seconds, own] = SCENES[scene] as (typeof SCENES)[number];
  const times = made[scene] ?? 0;
  const [ground, thing] = (times > 0 ? own : PAPER).map(parts) as [number[], number[]];
  const on = (t - (starts[scene] ?? 0)) / seconds;
  const small = Math.min(W, H);
  const r = small * (0.13 + 0.025 * scene) * (1 + 0.25 * on) * (times > 1 ? 1.35 : 1);
  const cx = W * (0.3 + 0.4 * (scene % 2 ? 1 - on : on));
  const floor = H * 0.78;
  const cy = floor - r * 0.7 - Math.abs(Math.sin(on * Math.PI * 2)) * H * 0.22;
  const pixels = new Uint8Array(W * H * 3);
  const line = Math.max(1.5, small / 110);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, (y - cy) / 0.72) - r;
      const filled = times > 0 ? d < 0 : Math.abs(d) < line;
      const bar = Math.abs(y - floor) < line && x > W * 0.1 && x < W * 0.9;
      const ink = filled || bar ? thing : ground;
      const light = times > 0 && !filled && !bar ? 1 - 0.3 * (y / H) : 1;
      for (let c = 0; c < 3; c++) pixels[(y * W + x) * 3 + c] = (ink[c] as number) * light;
    }
  }
  const block = Math.floor(W / BITS);
  for (let bit = 0; bit < BITS; bit++) {
    const from = bit * block * 3;
    for (let y = H - 3; y < H; y++) {
      pixels.fill((frame >> bit) & 1 ? 255 : 0, y * W * 3 + from, y * W * 3 + from + block * 3);
    }
  }
  return pixels;
}

const COLUMNS = 9;

/** The film as far as it is, and the sheet of its small pictures. */
function video(size: [number, number], made: readonly number[]) {
  const folder = mkdtempSync(join(tmpdir(), "fv-grow-"));
  const [w, h] = size;
  const half: [number, number] = [w / 2, h / 2];
  const run = (args: string[], input?: Buffer) => {
    const done = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args], {
      ...(input ? { input } : {}),
      stdio: [input ? "pipe" : "ignore", "ignore", "inherit"],
    });
    if (done.status !== 0) throw new Error(`ffmpeg ${done.status}`);
  };
  const frames = Array.from({ length: SECONDS * FPS }, (_, n) => draw(n, half, made));
  const [film, sheet] = [join(folder, "film.mp4"), join(folder, "sheet.jpg")];
  run(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", half.join("x"), "-r", `${FPS}`, "-i", "-"],
      ...["-f", "lavfi", "-i", `aevalsrc=0.3*sin(2*PI*t*(220+40*floor(t))):d=${SECONDS}:s=44100`],
      ...["-vf", `scale=${w}:${h}:flags=bicubic`, "-c:a", "aac", "-c:v", "libx264"],
      ...["-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-g", "30"],
      ...["-movflags", "+faststart", film],
    ],
    Buffer.concat(frames),
  );
  const small = { w: Math.round((w / h) * 120), h: 120 };
  const rows = Math.ceil((SECONDS * 2) / COLUMNS);
  run([
    ...["-i", film, "-frames:v", "1", "-vf"],
    `fps=2:start_time=0:round=up,scale=${small.w}:${small.h},tile=${COLUMNS}x${rows}`,
    sheet,
  ]);
  const files = { film: readFileSync(film), sheet: readFileSync(sheet) };
  rmSync(folder, { recursive: true, force: true });
  return { ...files, small };
}

function grows(slug: string, title: string, size: [number, number]): Film {
  const [w, h] = size;
  const say = "Bread that takes thirty hours.";
  const yes = { verdict: "approve", at: "2026-12-20T19:42:10.000Z", from: "app" } as const;
  const shown = (sheet: Partial<Sheet>, files: Film["files"]) => ({
    ...{ sheet: { say, ...sheet }, files, tall: w < h },
    decision: yes,
  });
  const drawn = [baker, dough, street].map((one) => one(w * 2, h * 2));
  const [a = "", b = "", c = ""] = drawn;
  const made = film(slug, title, [
    { step: "intent", ...shown({ pictures: [{ title: "Her", file: "a.svg" }] }, { "a.svg": a }) },
    {
      step: "explore",
      ...shown(
        {
          ask: "Which one?",
          answers: [{ id: "dough", title: "The dough", line: say, file: "b.svg" }],
        },
        { "b.svg": b },
      ),
    },
    { step: "plan", ...shown({ file: "c.svg" }, { "c.svg": c }) },
    { step: "looks", ...shown({ file: "a.svg" }, { "a.svg": a }) },
    { step: "moment", ...shown({ file: "b.svg" }, { "b.svg": b }) },
  ]);
  const { answer, files } = made;
  for (const { submission } of answer.gates) {
    for (const one of submission?.shown?.media ?? []) Object.assign(one, { w, h });
  }
  answer.stage = "cut";
  const timelines: Film["timelines"] = {};
  const scenes: Scene[] = SCENES.map(([name, seconds], i) => ({
    ...{ title: name, from: starts[i] ?? 0, to: (starts[i] ?? 0) + seconds, state: "sketch" },
  }));
  /** How often each of them was made. */
  const times = SCENES.map(() => 0);
  let count = 0;
  let growing: Growing = { path: "", seconds: SECONDS, scenes };
  const turn = ({ ready = [], making = {}, again = {} }: Turn) => {
    const at = new Date().toISOString();
    for (const i of ready) times[i] = (times[i] ?? 0) + 1;
    const next = growing.scenes.map((scene, i): Scene => {
      const { who: _, ...rest } = scene;
      if (ready.includes(i)) return { ...rest, state: "ready", at };
      if (making[i]) return { ...rest, state: "making", who: making[i] };
      if (again[i]) return { ...rest, state: "again", who: again[i] };
      return scene;
    });
    let { path } = growing;
    if (ready.length > 0 || !path) {
      path = `growing/${++count}.mp4`;
      const { film, sheet, small } = video(size, times);
      files[path] = film;
      files[`growing/${count}.jpg`] = sheet;
      timelines[path] = {
        seconds: SECONDS,
        lanes: [
          { part: "voice", peaks: Array.from({ length: 300 }, (_, i) => Math.sin(i / 9) ** 2) },
          { part: "music", peaks: Array.from({ length: 300 }, (_, i) => 0.3 + (i % 20) / 40) },
        ],
        pictures: {
          ...{ url: `/room/v0/media/${slug}/growing/${count}.jpg?v=1`, ...small, columns: COLUMNS },
          times: Array.from({ length: SECONDS * 2 }, (_, i) => i / 2),
        },
      };
    }
    growing = { path, seconds: SECONDS, scenes: next };
    const at_ = new Set(next.flatMap(({ who }) => who ?? []));
    answer.work = {
      ...{ director: "working", files: [], growing },
      helpers: HELPERS.filter(({ id }) => at_.has(id)),
    };
    const last = files[path] as Uint8Array;
    const media = [{ path, w, h, seconds: SECONDS, sound: true }];
    made.next = {
      submission: {
        ...{ files: [{ path, kind: "video", bytes: last.length }], truncated: false },
        shown: { round: 1, sheet: { say: "This is your film.", file: path }, media },
        scenes: next.map(({ title, from, to }) => ({ title, from, to })),
      },
    };
  };
  turn({ ready: [5], making: { 2: "h-move", 4: "h-draw" } });
  answer.talk = [
    {
      what: "answer",
      answer: {
        ...{ id: "a-plays", step: "cut", at: new Date().toISOString(), by: "fv-director" },
        words: "Your film plays already. The grey parts change one by one.",
      },
    },
  ];
  return { ...made, timelines, turn: (what) => turn(what as Turn) };
}

export function films(): Film[] {
  const waits = film("waits", "The wait", [{ step: "intent", sheet: { say: "Bread." } }]);
  waits.answer.stage = "cut";
  waits.answer.gates = [];
  waits.answer.work = {
    ...{ director: "working", files: [], making: { seconds: 9, of: 24 } },
    helpers: HELPERS.slice(0, 1),
  };
  return [
    grows("grows", "Thirty Hours", [576, 720]),
    grows("grows-wide", "Thirty Hours, wide", [960, 540]),
    grows("grows-tall", "Thirty Hours, tall", [480, 854]),
    waits,
  ];
}
