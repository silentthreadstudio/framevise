/**
 * Small media made at test time with ffmpeg's generators, in a temporary folder: no recorded
 * picture or sound lives in the repository. The one drawn picture is `typed-fira-28.png`, a
 * frame of code that `typing` reveals, since ffmpeg here has no filter to draw text.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BeatFilm, Format, FormatId } from "@framevise/spec";
import { execSignal } from "../../src/media/exec.ts";
import { beatStarts, filmSeconds } from "../../src/media/mix.ts";
import { film as cueFilm } from "../cues/film.ts";

/** The events read here; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: (code: number | null, signal: string | null) => void): void;
}

/**
 * Runs ffmpeg in the test runner's own process group, so it dies with a runner that is killed (a
 * limit, Ctrl-C, a CI cancel). `signal`, the test's deadline unless given, kills it and refuses it
 * once aborted; it settles once ffmpeg has exited.
 */
export function ffmpeg(args: readonly string[], signal = execSignal()): Promise<void> {
  const fail = (how: string, stderr = "") =>
    new Error(`ffmpeg ${args.join(" ")} (${how}): ${stderr.trim() || "no output"}`);
  const stopped = (s: AbortSignal) =>
    `stopped, ${s.reason instanceof Error ? s.reason.message : String(s.reason)}`;
  if (signal?.aborted) return Promise.reject(fail(stopped(signal)));
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-v", "error", "-y", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
      ...(signal ? { signal, killSignal: "SIGKILL" as const } : {}),
    });
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (text: string) => {
      stderr += text;
    });
    // An abort is reported once the process is gone, on `close`; a spawn that fails has no close.
    const events = child as unknown as ChildEvents;
    events.on("error", (e) => {
      if (e.name !== "AbortError") reject(fail(e.message, stderr));
    });
    events.on("close", (code, sig) => {
      if (code === 0) resolve();
      else if (signal?.aborted) reject(fail(stopped(signal), stderr));
      else reject(fail(sig ? `signal ${sig}` : `exit ${code}`, stderr));
    });
  });
}

/** A temporary folder and a way to remove it. */
export function scratch(prefix = "fv-media-"): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * A moving test pattern (`testsrc2`) of `frames` frames, w x h at `fps`, every frame different;
 * `color` gives a flat colour instead, every frame the same.
 */
export async function video(
  path: string,
  opts: { w: number; h: number; fps: number; frames: number; color?: string },
  signal?: AbortSignal,
): Promise<string> {
  const size = `${opts.w}x${opts.h}`;
  const source = opts.color
    ? `color=c=${opts.color}:s=${size}:r=${opts.fps}`
    : `testsrc2=s=${size}:r=${opts.fps}`;
  await ffmpeg(
    [
      ...["-f", "lavfi", "-i", source],
      ...["-frames:v", String(opts.frames), "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/** A light 480x270 picture with five letters E, 20 px high from `top` on: too small to be read. */
export async function smallLine(path: string, top: number, signal?: AbortSignal): Promise<void> {
  const ink = "color=0x1e1e1e:t=fill";
  const boxes = [40, 57, 74, 91, 108].flatMap((x) => [
    `drawbox=x=${x}:y=${top}:w=3:h=20:${ink}`,
    ...[0, 10, 17].map((down) => `drawbox=x=${x}:y=${top + down}:w=12:h=3:${ink}`),
  ]);
  const paper = "color=c=0xe1e1e1:s=480x270,format=rgb24";
  const graph = [paper, ...boxes].join(",");
  await ffmpeg(["-f", "lavfi", "-i", graph, "-frames:v", "1", path], signal);
}

/** A sine tone as a WAV file. */
export async function tone(
  path: string,
  seconds: number,
  hz = 440,
  signal?: AbortSignal,
): Promise<string> {
  await ffmpeg(["-f", "lavfi", "-i", `sine=f=${hz}:d=${seconds}:r=48000`, path], signal);
  return path;
}

/**
 * A voice stand-in at 48 kHz: `words` (`[from, to]` seconds) of a 1 kHz tone at 0.3 of full
 * scale (-13.5 dBFS RMS over any 10 ms), and silence between them: digital, or with `floorDbfs`
 * a white noise floor at that RMS, like a take's room tone.
 */
export async function speech(
  path: string,
  opts: { seconds: number; words: readonly [number, number][]; floorDbfs?: number },
  signal?: AbortSignal,
): Promise<string> {
  const voiced = opts.words.map(([a, b]) => `between(t\\,${a}\\,${b})`).join("+");
  const floor =
    opts.floorDbfs === undefined
      ? ""
      : `+${10 ** (opts.floorDbfs / 20) * Math.sqrt(3)}*(2*random(0)-1)`;
  await ffmpeg(
    [
      ...["-f", "lavfi", "-i"],
      `aevalsrc=0.3*sin(2*PI*1000*t)*gt(${voiced}\\,0)${floor}:s=48000:d=${opts.seconds}`,
      path,
    ],
    signal,
  );
  return path;
}

/**
 * A voice stem as the mix places it (`mixJob`'s clips): each beat's slice of `take` at its beat's
 * start plus its `at`, with a 10 ms fade in and 30 ms out, digital silence between, over the
 * film's length. A slice longer than its beat from `at` sounds across the cut that ends it.
 * Written as a 48 kHz mono WAV.
 */
export async function placedStem(
  film: BeatFilm,
  take: string,
  path: string,
  signal?: AbortSignal,
): Promise<string> {
  const starts = beatStarts(film);
  const slices = film.beats.flatMap((b) =>
    b.voice ? [{ ...b.voice, at: (starts.get(b.id) ?? 0) + b.voice.at }] : [],
  );
  const graph = [
    `[0:a]asplit=${slices.length}${slices.map((_, i) => `[s${i}]`).join("")}`,
    ...slices.map(({ slice: [from, to], at }, i) =>
      [
        `[s${i}]atrim=${from}:${to},asetpts=PTS-STARTPTS`,
        `afade=t=in:d=0.01,afade=t=out:st=${Math.max(0, to - from - 0.03)}:d=0.03`,
        `adelay=${Math.round(at * 48000)}S:all=1[c${i}]`,
      ].join(","),
    ),
    `${slices.map((_, i) => `[c${i}]`).join("")}amix=inputs=${slices.length}:normalize=0,apad=whole_dur=${filmSeconds(film)}`,
  ].join(";");
  await ffmpeg(["-i", take, "-filter_complex", graph, "-ac", "1", "-ar", "48000", path], signal);
  return path;
}

/** A small format, so assembled test films encode fast. */
export function smallFormat(w: number, h: number): Format {
  return {
    w,
    h,
    safe: {
      title: { x: 0, y: 0, w, h },
      action: { x: 0, y: 0, w, h },
      captions: { x: 0, y: 0, w, h },
    },
    floors: { textPx: 40, labelCapPx: 54 },
  };
}

/** A beat film at 30 fps with beats of the given lengths (seconds) and small formats. */
export function beatFilm(
  durs: Record<string, number>,
  formats: Partial<Record<FormatId, Format>> = { "16x9": smallFormat(64, 36) },
): BeatFilm {
  const f = cueFilm(
    Object.entries(durs).map(([id, dur]) => ({ id, dur, dir: `beats/${id}/` })),
    { formats: Object.keys(formats) as FormatId[] },
  );
  return { ...f, formats };
}

/**
 * `seconds` of moving pattern, then `stillSeconds` of one flat colour, then `seconds` more of
 * pattern: a still in the middle of the picture.
 */
export async function withStill(
  path: string,
  opts: { w: number; h: number; fps: number; seconds: number; stillSeconds: number },
  signal?: AbortSignal,
): Promise<string> {
  const s = `s=${opts.w}x${opts.h}:r=${opts.fps}`;
  await ffmpeg(
    [
      "-filter_complex",
      [
        `testsrc2=${s}:d=${opts.seconds}[a]`,
        `color=c=gray:${s}:d=${opts.stillSeconds}[b]`,
        `testsrc2=${s}:d=${opts.seconds}[c]`,
        "[a][b][c]concat=n=3",
      ].join(";"),
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/** Colour clips joined on straight cuts: `[["red", 10], ["blue", 10]]` cuts at frame 10. */
export async function colourCuts(
  path: string,
  clips: readonly [string, number][],
  opts: { w: number; h: number; fps: number },
  signal?: AbortSignal,
): Promise<string> {
  const s = `s=${opts.w}x${opts.h}:r=${opts.fps}`;
  await ffmpeg(
    [
      "-filter_complex",
      [
        ...clips.map(([c, n], i) => `color=c=${c}:${s}:d=${n / opts.fps}[c${i}]`),
        `${clips.map((_, i) => `[c${i}]`).join("")}concat=n=${clips.length}`,
      ].join(";"),
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/**
 * A still pattern panned: a `window`-wide 16:9 window slides `step` px a frame (1 by default)
 * across a still twice its size, averaged down to w x h. A 1920 window at 1 px a frame and 30 fps
 * pans 1.6 % of the width a second.
 */
export async function pan(
  path: string,
  opts: { w: number; h: number; fps: number; window: number; seconds: number; step?: number },
  signal?: AbortSignal,
): Promise<string> {
  const [ww, wh] = [opts.window, Math.round((opts.window * 9) / 32) * 2];
  await ffmpeg(
    [
      "-filter_complex",
      [
        `testsrc2=s=${2 * ww}x${2 * wh}:r=${opts.fps},trim=end_frame=1`,
        `loop=loop=${Math.round(opts.seconds * opts.fps) - 1}:size=1`,
        // Planar RGB, so the window moves a pixel at a time (4:2:0 would round it to two).
        `format=gbrp,crop=${ww}:${wh}:x=n*${opts.step ?? 1}:y=${wh / 2}`,
        `scale=${opts.w}:${opts.h}:flags=area`,
      ].join(","),
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/**
 * One frame of the test pattern held for `seconds` at 30 fps, w x h. `after` continues the graph
 * from the held frame (`,noise=…` filters it; `[s];…` labels it for an overlay); `encode` replaces
 * the lossless encode.
 */
export async function heldStill(
  path: string,
  opts: { w: number; h: number; seconds: number; after?: string; encode?: string[] },
  signal?: AbortSignal,
): Promise<string> {
  await ffmpeg(
    [
      "-filter_complex",
      `testsrc2=s=${opts.w}x${opts.h}:r=30,trim=end_frame=1,loop=loop=${opts.seconds * 30 - 1}:size=1${opts.after ?? ""}`,
      ...(opts.encode ?? ["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"]),
      path,
    ],
    signal,
  );
  return path;
}

/** `holdSeconds` of one flat colour, then `seconds` of moving pattern: a hold that opens a film. */
export async function openingHold(
  path: string,
  opts: { w: number; h: number; fps: number; holdSeconds: number; seconds: number },
  signal?: AbortSignal,
): Promise<string> {
  const s = `s=${opts.w}x${opts.h}:r=${opts.fps}`;
  await ffmpeg(
    [
      "-filter_complex",
      [
        `color=c=gray:${s}:d=${opts.holdSeconds}[a]`,
        `testsrc2=${s}:d=${opts.seconds}[b]`,
        "[a][b]concat=n=2",
      ].join(";"),
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/**
 * A caption read out word by word on a dark 640x360 still, 3 s at 30 fps: 12 words of five
 * thin grey strokes, word k turning white at 0.25 k s and staying lit, blurred (sigma 4) as
 * antialiased type is, so each highlight's edges change by only a few levels.
 */
export async function captionHighlight(path: string, signal?: AbortSignal): Promise<string> {
  const strokes = Array.from({ length: 12 }, (_, k) =>
    Array.from({ length: 5 }, (_, j) => {
      const box = `x=${42 + k * 35 + j * 5}:y=300:w=2:h=10:t=fill`;
      return `,drawbox=${box}:color=0x606060,drawbox=${box}:color=white:enable='gte(t\\,${0.25 * k})'`;
    }).join(""),
  ).join("");
  await ffmpeg(
    [
      ...["-f", "lavfi", "-i", "color=c=0x1e1e1e:s=640x360:r=30:d=3"],
      ...["-vf", `format=yuv444p${strokes},gblur=sigma=4`],
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}

/**
 * Code typed on a still editor, as the verifier's recheck round 4 drew it: 4 s of 1080p at 30 fps,
 * 28 px monospace light grey on dark grey, 12 characters a second, a 3 px cursor blinking each
 * half second. `typed-fira-28.png` is its last line fully typed (`  const res = await fetch(...)`
 * at x 120, y 284, under two lines of code at y 200 and 242), drawn with PIL as the verifier's
 * probe draws it, in Fira Code Nerd Font Mono Regular (SIL Open Font License 1.1): 17 px a
 * character at 28 px, as Menlo is, and the same share of the frame changing. A box of the
 * background hides what is not typed yet, uncovering one character at a time.
 */
export async function typing(path: string, signal?: AbortSignal): Promise<string> {
  const frame = fileURLToPath(new URL("typed-fira-28.png", import.meta.url));
  // After the line's two spaces and n * 12 / 30 of its 65 characters.
  const x = "120+17*(2+min(65\\,floor(n*2/5)))";
  await ffmpeg(
    [
      ...["-loop", "1", "-framerate", "30", "-t", "4", "-i", frame],
      "-filter_complex",
      [
        "color=c=0x1e1e1e:s=1800x44:r=30[cover]",
        "color=c=white:s=3x29:r=30[cursor]",
        `[0][cover]overlay=x='${x}':y=280:shortest=1[typed]`,
        `[typed][cursor]overlay=x='${x}':y=284:shortest=1:enable='lt(mod(n\\,30)\\,15)'`,
      ].join(";"),
      ...["-c:v", "libx264", "-crf", "15", "-pix_fmt", "yuv420p"],
      path,
    ],
    signal,
  );
  return path;
}

/**
 * A panel on a paper-coloured 256x144 picture, 2 s at `fps` (30 by default): at x 64-192,
 * y 40-104 (22 % of the frame), showing moving test pattern, or a flat `fill` colour (a card),
 * and from frame `swapAt` on a different picture, colour bars (panel A, then panel B). `box`
 * fills the panel (or the `whole` picture) with one flat colour over frames `from` to `to`, as an
 * opacity fade that goes wrong turns a panel into a black rectangle.
 */
export async function panelBox(
  path: string,
  opts: {
    fps?: number;
    fill?: string;
    swapAt?: number;
    box?: { color: string; from: number; to: number; whole?: boolean };
  } = {},
  signal?: AbortSignal,
): Promise<string> {
  const { box } = opts;
  const r = `r=${opts.fps ?? 30}:d=2`;
  const area = box?.whole ? "x=0:y=0:w=iw:h=ih" : "x=64:y=40:w=128:h=64";
  const between = (from: number, to: number) => `'between(n\\,${from}\\,${to})'`;
  await ffmpeg(
    [
      "-filter_complex",
      [
        `color=c=0xf0e8d8:s=256x144:${r}[bg]`,
        `${opts.fill ? `color=c=${opts.fill}:s=128x64` : "testsrc2=s=128x64"}:${r}[a]`,
        `smptebars=s=128x64:${r}[b]`,
        "[bg][a]overlay=x=64:y=40:shortest=1[one]",
        [
          `[one][b]overlay=x=64:y=40:shortest=1:enable=${between(opts.swapAt ?? 1e6, 1e6)}`,
          "format=yuv444p",
          ...(box
            ? [`drawbox=${area}:color=${box.color}:t=fill:enable=${between(box.from, box.to)}`]
            : []),
        ].join(","),
      ].join(";"),
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      path,
    ],
    signal,
  );
  return path;
}
