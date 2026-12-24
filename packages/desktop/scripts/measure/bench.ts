/**
 * The screening room measured in the built app, and a prototype of the next one beside it: a drag,
 * single seeks, frame times, React's commits while playing, the time from Space to picture and sound,
 * opening time, idle memory and the page policy. Each target is launched afresh for every run, in the
 * hidden Electron the built-app tests use, with its sound muted, and is driven over the DevTools
 * protocol. Every number carries the machine's 1-minute load. macOS and ffmpeg.
 *
 * A hidden window is drawn by the same compositor clock, and each run prints what that clock did
 * (`hidden window` rows). It cannot show what a screen does with a frame, or what a speaker adds.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, writeRegistry } from "@framevise/engine/client";
import { electronWithoutDockIcon, removeElectronCopy } from "../../test/renderer/electron-app.ts";
import {
  type Budget,
  dragValues,
  FOOTPRINT_BUDGET_MB,
  footprintOf,
  judge,
  keyValues,
  loudStarts,
  mb,
  pidsInside,
  playValues,
  seekValues,
  sweep,
  type Values,
  variantOf,
} from "./lib.ts";

export interface BenchOptions {
  work: string;
  runs: number;
  /** A film of one tall format: measured as it is, and with a full picture every half and quarter. */
  tall?: string;
  /** One film in 16:9, 9:16 and 1:1, in that order. */
  formats?: string[];
  /** The folder of the prototype's page. */
  prototype?: string;
  only?: string[];
}

const DESKTOP = resolve(import.meta.dirname, "../..");
const FIXTURE = resolve(DESKTOP, "../spec/test/fixtures/valid/beat-film/film.json");
const RUNNER = join(DESKTOP, "test/renderer/screening/app");
const FORMATS = ["16x9", "9x16", "1x1"] as const;
/** The engine's output encode (`media/assemble.ts`), on four threads so as to leave the Mac usable. */
const ENCODE = "-c:v libx264 -preset medium -crf 15 -pix_fmt yuv420p -threads 4".split(" ");
const DRAG_MS = 10_000;
const SEEKS = 20;
const KEY_PRESSES = 10;
const IDLE_MS = 10_000;

const ffprobe = (file: string, entries: string) =>
  execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", entries, "-of", "json", file],
    { encoding: "utf8" },
  );
function videoFacts(file: string) {
  const json = JSON.parse(ffprobe(file, "stream=width,height,r_frame_rate:format=duration"));
  const [num, den] = String(json.streams[0].r_frame_rate).split("/").map(Number);
  return {
    w: Number(json.streams[0].width),
    h: Number(json.streams[0].height),
    fps: (num as number) / (den as number),
    seconds: Number(json.format.duration),
  };
}

/**
 * Makes `out` through a name of its own beside it, so what stands at `out` is always whole: a make that
 * fails or is stopped leaves nothing that a later run would take for the file.
 */
export function made(out: string, make: (part: string) => void): string {
  if (existsSync(out)) return out;
  // The extension stays last: ffmpeg reads the container from it.
  const part = out.replace(/(\.[^.]+)$/, ".part$1");
  rmSync(part, { force: true });
  make(part);
  renameSync(part, out);
  return out;
}

const ffmpeg = (out: string, args: string[]) =>
  made(out, (part) => {
    execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args, "-movflags", "+faststart", part], {
      stdio: ["ignore", "inherit", "inherit"],
    });
  });

/** Takes no room on APFS, and is a file of its own: the engine serves no file with a second name. */
const clone = (from: string, to: string) => copyFileSync(from, to, constants.COPYFILE_FICLONE);

/** What a made file depends on, short enough for its name. */
const keyOf = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);

/**
 * The files a target plays, made under `work/media` from the films named on the command line. A made
 * file is named for its source and settings, so another source or setting is another file.
 */
export function media(
  options: Pick<BenchOptions, "work" | "tall" | "formats">,
  target: string,
): string[] {
  const dir = join(options.work, "media");
  mkdirSync(dir, { recursive: true });
  const kept = (value: string | undefined, flag: string, name: string) => {
    if (value === undefined) throw new Error(`${target} needs ${flag}`);
    if (!existsSync(value)) throw new Error(`${flag}: no file at ${value}`);
    const { size, mtimeMs } = statSync(value);
    const out = join(dir, `${name}-${keyOf(realpathSync(value), size, mtimeMs)}.mp4`);
    return made(out, (part) => clone(value, part));
  };
  const variant = variantOf(target);
  if (variant === "one" || variant === "three") {
    const files = FORMATS.map((format, i) =>
      kept(options.formats?.[i], `--formats (${format})`, `multi-${format}`),
    );
    return variant === "one" ? files.slice(0, 1) : files;
  }
  const tall = kept(options.tall, "--tall", "tall");
  const spaced = (name: string, every: number, other: string[] = []) => {
    const g = Math.round(videoFacts(tall).fps * every);
    const encode = [...ENCODE, ...other, "-g", `${g}`, "-c:a", "copy"];
    // The source's own key is in its name.
    return ffmpeg(join(dir, `${name}-${keyOf(tall, encode)}.mp4`), ["-i", tall, ...encode]);
  };
  if (variant === "tall") return [tall];
  if (variant === "quarter") return [spaced("tall-quarter", 0.25)];
  if (variant === "half") return [spaced("tall-half", 0.5)];
  // Fifteen minutes: a half-second encode over and over, copied, so it is one long file of it. At a
  // lower quality than the master, which keeps it near 1 GB.
  const piece = spaced("long-piece", 0.5, ["-crf", "20"]);
  const seconds = videoFacts(piece).seconds;
  const times = Math.ceil(900 / seconds);
  // The picture is joined alone and the sound laid under it after: joined together, the sound's
  // lead-in pushes the picture past zero, and the room cannot step such a file.
  const picture = ffmpeg(join(dir, `long-picture-${keyOf(piece)}.mp4`), [
    ...["-i", piece, "-an", "-c", "copy"],
  ]);
  const list = join(dir, "long.txt");
  writeFileSync(list, `file '${picture}'\n`.repeat(times));
  const out = join(dir, `long-${keyOf(picture, times, "sound apart")}.mp4`);
  return [
    ffmpeg(out, [
      ...["-f", "concat", "-safe", "0", "-i", list, "-stream_loop", "-1", "-vn", "-i", piece],
      ...["-map", "0:v", "-map", "1:a?", "-c:v", "copy", "-c:a", "aac", "-t", `${times * seconds}`],
    ]),
  ];
}

const filmId = (name: string) => `bench-${name}`;

/** A film at its film gate, waiting, in the engine of `home`. Made afresh by every invocation. */
async function film(options: BenchOptions, scratch: string, name: string, home: string) {
  const id = filmId(name);
  const dir = join(scratch, "films", id);
  const files = media(options, name);
  const engine = await connect({ home });
  if (existsSync(dir)) return;
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const sizes = files.map(videoFacts);
  // A tall film of no format framevise names is declared as the vertical one, at its own size.
  const formats = files.length === 1 && name !== "one" ? (["9x16"] as const) : FORMATS;
  const declared = Object.fromEntries(
    files.map((_, i) => {
      const format = formats[i] as (typeof FORMATS)[number];
      const { w, h } = sizes[i] as { w: number; h: number };
      const like = fixture.formats[format === "1x1" ? "16x9" : format];
      return [format, { ...like, w, h }];
    }),
  );
  mkdirSync(join(dir, "film/renders"), { recursive: true });
  const fps = sizes[0]?.fps;
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...fixture, id, fps, formats: declared }));
  Object.keys(declared).forEach((format, i) => {
    clone(files[i] as string, join(dir, `film/renders/${id}-${format}.mp4`));
  });
  const stage = { id: "film", agent: "a", skill: "s", refs: [], expects: [], allowedJobs: [] };
  const listed = join(scratch, "films.json");
  const known: string[] = existsSync(listed) ? JSON.parse(readFileSync(listed, "utf8")) : [];
  const all = [...new Set([...known, dir])];
  writeFileSync(listed, JSON.stringify(all));
  writeRegistry(
    all.map((d) => ({
      dir: d,
      definition: { mode: "film" as const, stages: [{ ...stage, gate: "film" as const }] },
    })),
    home,
  );
  const sent = await engine.submit({ film: dir, step: "film" });
  if (!sent.ok) throw new Error(`${name}: ${JSON.stringify(sent)}`);
  await engine.gateOpen({ film: dir, stage: "film" });
}

/** The prototype over one of the measured files, or (`proto`) over its own. */
function prototypePage(options: BenchOptions, scratch: string, name: string): string {
  if (!options.prototype) throw new Error(`${name} needs --prototype`);
  const dir = join(scratch, "proto", name);
  if (!existsSync(dir)) {
    cpSync(options.prototype, dir, { recursive: true });
    if (name !== "proto") {
      const [file] = media(options, name) as [string];
      rmSync(join(dir, "media/film.webm"));
      rmSync(join(dir, "media/film.mp4"));
      clone(file, join(dir, "media/film.mp4"));
      const source = readFileSync(join(dir, "peaks.js"), "utf8");
      const data = JSON.parse(source.slice(source.indexOf("{"), source.lastIndexOf("}") + 1));
      const { seconds, fps } = videoFacts(file);
      const scale = seconds / data.duration;
      data.scenes = data.scenes.map((s: { at: number }) => ({ ...s, at: s.at * scale }));
      writeFileSync(
        join(dir, "peaks.js"),
        `window.FILM = ${JSON.stringify({ ...data, duration: seconds, fps })};\n`,
      );
    }
  }
  return `file://${join(dir, "index.html")}`;
}

/** The DevTools protocol over one page. */
async function devtools(url: string) {
  const socket = new WebSocket(url);
  await new Promise((done, failed) => {
    socket.onopen = done;
    socket.onerror = failed;
  });
  let id = 0;
  const waiting = new Map<number, (message: { error?: unknown; result?: unknown }) => void>();
  const said: string[] = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) return waiting.get(message.id)?.(message);
    const entry = message.params?.entry;
    if (message.method === "Log.entryAdded" && entry.level !== "verbose") said.push(entry.text);
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      said.push(String(message.params.args[0]?.value));
    }
  };
  const send = (method: string, params: object = {}) =>
    new Promise<unknown>((done, failed) => {
      const at = ++id;
      const late = setTimeout(() => failed(new Error(`${method} did not answer`)), 60_000);
      waiting.set(at, (message) => {
        clearTimeout(late);
        waiting.delete(at);
        if (message.error) failed(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else done(message.result);
      });
      socket.send(JSON.stringify({ id: at, method, params }));
    });
  const js = async <T>(expression: string): Promise<T> => {
    const reply = (await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as { result: { value: T }; exceptionDetails?: unknown };
    if (reply.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  };
  return { send, js, said, close: () => socket.close() };
}

/** Before any page script: React reports its commits here, and the policy its refusals. */
const PROBE = `
  window.__commits = 0;
  window.__refused = [];
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
    onCommitFiberRoot: () => { window.__commits++; },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {},
  };
  addEventListener('securitypolicyviolation', (e) =>
    window.__refused.push(e.violatedDirective + ' ' + e.blockedURI));
`;

/** Ends each hidden Electron still running and removes its folder, at once and without waiting. */
const running = new Set<() => void>();

/** Electron on the built app, hidden: the built-app tests' own runner, with one scenario of ours. */
async function launch(electron: string, home: string) {
  const temp = mkdtempSync(join(tmpdir(), "fv-bench-run-"));
  const scenario = join(temp, "scenario.cjs");
  // Ends by itself if this process dies before it can stop it.
  writeFileSync(
    scenario,
    `module.exports = async ({ win }) => {
      win().webContents.setAudioMuted(true);
      await new Promise((resolve) => setTimeout(resolve, 480000));
    };`,
  );
  const child = spawn(
    electron,
    [
      join(RUNNER, "runner.cjs"),
      "--remote-debugging-port=0",
      "--allow-file-access-from-files",
      "--force-color-profile=srgb",
    ],
    {
      env: {
        ...process.env,
        SCENARIO: relative(RUNNER, scenario),
        DESKTOP,
        USER_DATA: join(temp, "user"),
        FRAMEVISE_HOME: home,
        FRAMEVISE_SRGB_RELAUNCHED: "1",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  const drop = () => {
    child.kill("SIGKILL");
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  running.add(drop);
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      // Its stderr closes when the process is gone.
      const gone = new Promise((done) => child.stderr.on("close", done));
      child.kill("SIGTERM");
      await gone;
    }
    drop();
    running.delete(drop);
  };
  try {
    const port = await new Promise<string>((done, failed) => {
      let text = "";
      const late = setTimeout(() => failed(new Error(`no DevTools port: ${text}`)), 60_000);
      child.stderr.on("data", (chunk) => {
        text += chunk;
        const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(text);
        if (!found) return;
        clearTimeout(late);
        done(found[1] as string);
      });
    });
    let target: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 300 && !target; i++) {
      const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
      }[];
      target = list.find((t) => t.type === "page" && t.url.startsWith("framevise-room:"));
      if (!target) await sleep(100);
    }
    if (!target) throw new Error("no room page");
    const page = await devtools(target.webSocketDebuggerUrl);
    for (const domain of ["Page", "Runtime", "Log"]) await page.send(`${domain}.enable`);
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
    return { page, stop, pid: child.pid as number };
  } catch (error) {
    await stop();
    throw error;
  }
}

type Page = Awaited<ReturnType<typeof devtools>>;

async function until(page: Page, expression: string, what: string, ms = 180_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.js(`!!(${expression})`).catch(() => false)) return;
    await sleep(50);
  }
  throw new Error(`never ${what}: ${await page.js("document.body.innerText.slice(0, 1500)")}`);
}

/** The two pages' own parts, by one name each. */
const ROOM = {
  video: "document.querySelector('.screen-video[data-active]')",
  track: "document.querySelector('.scrubber')",
};
const PROTO = {
  video: "document.querySelector('#video')",
  track: "document.querySelector('#ruler')",
};
type Parts = typeof ROOM;

async function box(page: Page, parts: Parts) {
  return page.js<{ x: number; y: number; w: number }>(`(() => {
    const e = ${parts.track};
    e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect();
    return { x: r.left + 1, y: r.top + r.height / 2, w: r.width - 2 };
  })()`);
}

const mouse = (page: Page, type: string, x: number, y: number) =>
  page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: 1, clickCount: 1 });

async function click(page: Page, parts: Parts, at: number) {
  const { x, y, w } = await box(page, parts);
  await mouse(page, "mousePressed", x + w * at, y);
  await mouse(page, "mouseReleased", x + w * at, y);
}

/** How often the screen's clock ticked, and how often a playing video gave a new picture. */
async function playing(page: Page, parts: Parts) {
  await click(page, parts, 0.1);
  await sleep(500);
  await page.js(`${parts.video}.play()`);
  await sleep(500);
  const seen = await page.js<{ times: number[]; ticks: number; commits: number }>(
    `new Promise((resolve) => {
      const video = ${parts.video};
      const times = [];
      let ticks = 0, done = false;
      const commits = window.__commits;
      const frame = (_, f) => { if (!done) { times.push(f.mediaTime); video.requestVideoFrameCallback(frame); } };
      const tick = () => { if (!done) { ticks++; requestAnimationFrame(tick); } };
      video.requestVideoFrameCallback(frame);
      requestAnimationFrame(tick);
      setTimeout(() => { done = true; resolve({ times, ticks, commits: window.__commits - commits }); }, 5000);
    })`,
  );
  await page.js(`${parts.video}.pause()`);
  return playValues(seen, 5000);
}

/** Ten seconds of the mouse held down and moved along the whole length, to and fro every five. */
async function drag(page: Page, parts: Parts) {
  const { x, y, w } = await box(page, parts);
  await page.js(`(() => {
    const video = ${parts.video};
    const run = (window.__drag = { times: [], gaps: [], tasks: [], on: true });
    const frame = (_, f) => { if (run.on) { run.times.push(f.mediaTime); video.requestVideoFrameCallback(frame); } };
    let last;
    const tick = (now) => { if (run.on) { if (last) run.gaps.push(now - last); last = now; requestAnimationFrame(tick); } };
    new PerformanceObserver((list) => run.on && run.tasks.push(...list.getEntries().map((e) => e.duration)))
      .observe({ entryTypes: ['longtask'] });
    video.requestVideoFrameCallback(frame);
    requestAnimationFrame(tick);
  })()`);
  const from = performance.now();
  await mouse(page, "mousePressed", x, y);
  while (performance.now() - from < DRAG_MS) {
    await mouse(page, "mouseMoved", x + w * sweep(performance.now() - from, 5000), y);
    await sleep(16);
  }
  const ms = performance.now() - from;
  const seen = await page.js<{ times: number[]; gaps: number[]; tasks: number[] }>(
    "(window.__drag.on = false, window.__drag)",
  );
  await mouse(page, "mouseReleased", x, y);
  return dragValues(seen, ms);
}

/** A click somewhere else on the track, timed to the first picture that differs. */
async function seeks(page: Page, parts: Parts, random: () => number) {
  const times: number[] = [];
  for (let i = 0; i < SEEKS; i++) {
    const at = (i % 2 ? 0.55 : 0.05) + random() * 0.4;
    await page.js(`(() => {
      const video = ${parts.video};
      window.__seek = new Promise((resolve) => {
        let from;
        const before = video.currentTime;
        const late = setTimeout(() => resolve(null), 8000);
        const frame = (_, f) => {
          if (from === undefined || Math.abs(f.mediaTime - before) < 0.05) {
            return video.requestVideoFrameCallback(frame);
          }
          clearTimeout(late);
          resolve(performance.now() - from);
        };
        addEventListener('pointerdown', (e) => { from = e.timeStamp; }, { capture: true, once: true });
        video.requestVideoFrameCallback(frame);
      });
    })()`);
    await click(page, parts, at);
    const ms = await page.js<number | null>("window.__seek");
    if (ms !== null) times.push(ms);
    await sleep(100);
  }
  return seekValues(times, SEEKS);
}

/** The film's sound as one channel of 2 kHz samples; none for a film with no sound track. */
function samplesOf(file: string): Int16Array {
  const listed = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=index",
      "-of",
      "csv=p=0",
      file,
    ],
    { encoding: "utf8" },
  );
  if (!listed.trim()) return new Int16Array(0);
  const pcm = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "2000", "-f", "s16le", "-"],
    { maxBuffer: 1 << 28 },
  );
  return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 1);
}

const SOUND_ROWS = ["space to sound: median, ms", "space to sound: p95, ms"];

/** A film with no sound keeps its picture timing, and only its picture's presses can go unheard. */
export function silentKeyValues(picture: readonly number[], asked: number): Values {
  const values = keyValues(picture, [], asked);
  for (const row of SOUND_ROWS) delete values[row];
  return { ...values, "space: presses unanswered": asked - picture.length };
}

/** Space, timed to the first new picture and to the first sound above silence in the audio graph. */
async function keys(page: Page, parts: Parts, file: string, random: () => number) {
  const samples = samplesOf(file);
  const starts = loudStarts(samples, 2000);
  const silent = !samples.some((v) => Math.abs(v) > 600);
  if (!silent && starts.length === 0) {
    throw new Error("the film is never loud for half a second: no sound to time");
  }
  const seconds = samples.length / 2000;
  // The element's sound goes into a graph that is silent past the probe, so nothing is heard.
  if (!silent) {
    await page.js(`(async () => {
    const context = new AudioContext();
    const source = context.createMediaElementSource(${parts.video});
    const probe = context.createScriptProcessor(256, 2, 2);
    source.connect(probe);
    probe.connect(context.destination);
    probe.onaudioprocess = (e) => {
      if (window.__heard && e.inputBuffer.getChannelData(0).some((v) => Math.abs(v) > 0.003)) {
        window.__heard(performance.now());
        window.__heard = undefined;
      }
    };
    await context.resume();
  })()`);
  }
  const picture: number[] = [];
  const sound: number[] = [];
  for (let i = 0; i < KEY_PRESSES; i++) {
    const at = silent
      ? random() * 0.8
      : (starts[Math.floor(random() * starts.length)] as number) / seconds;
    await click(page, parts, at);
    await sleep(700);
    await page.js(`(() => {
      const video = ${parts.video};
      document.activeElement?.blur();
      window.__key = new Promise((resolve) => {
        let from, seen, heard;
        const before = video.currentTime;
        const late = setTimeout(() => resolve({ picture: seen ?? null, sound: heard ?? null }), 5000);
        const both = () => {
          if (seen === undefined || (heard === undefined && !${silent})) return;
          clearTimeout(late);
          resolve({ picture: seen, sound: heard });
        };
        const frame = (_, f) => {
          if (from === undefined || f.mediaTime <= before + 0.001) return video.requestVideoFrameCallback(frame);
          seen = performance.now() - from;
          both();
        };
        addEventListener('keydown', (e) => {
          from = e.timeStamp;
          window.__heard = (at) => { heard = at - from; both(); };
        }, { capture: true, once: true });
        video.requestVideoFrameCallback(frame);
      });
    })()`);
    const space = { key: " ", code: "Space", windowsVirtualKeyCode: 32 };
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: " ", ...space });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...space });
    const took = await page.js<{ picture: number | null; sound: number | null }>("window.__key");
    if (took.picture !== null) picture.push(took.picture);
    if (took.sound !== null) sound.push(took.sound);
    await page.js(`${parts.video}.pause()`);
    await sleep(300);
  }
  const values = silent
    ? silentKeyValues(picture, KEY_PRESSES)
    : keyValues(picture, sound, KEY_PRESSES);
  return { values, silent };
}

/** Summed footprint of every process of the hidden app, in MB. */
function footprint(app: string, temp: string): number {
  const ps = execFileSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" });
  const pids = pidsInside(ps, app);
  const file = join(temp, "footprint.json");
  execFileSync("footprint", ["-j", file, ...pids.flatMap((p) => ["-p", `${p}`])], {
    stdio: "ignore",
  });
  return mb(footprintOf(JSON.parse(readFileSync(file, "utf8"))).total);
}

async function measureOnce(
  options: BenchOptions,
  scratch: string,
  name: string,
  electron: string,
  run: number,
) {
  const home = join(scratch, "home");
  const room = !name.startsWith("proto") && name !== "empty";
  if (room) await film(options, scratch, name, home);
  else await connect({ home });
  const url = name.startsWith("proto") ? prototypePage(options, scratch, name) : undefined;
  const values: Values = {};
  const notes: string[] = [];
  let silent = false;
  const load = loadavg()[0] as number;
  const { page, stop } = await launch(electron, home);
  let said: string[] = [];
  try {
    let seed = 7 + run;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const parts = url ? PROTO : ROOM;
    // Reloaded, so the probe is in before the page's own scripts.
    const from = performance.now();
    if (url) await page.send("Page.navigate", { url });
    else {
      await page.send("Page.reload");
      await until(page, "document.querySelector('[data-part=bar]')", "drawn");
    }
    if (url) {
      await until(page, `${parts.video}?.readyState >= 2`, "ready");
      values["open to first picture, s"] = (performance.now() - from) / 1000;
    } else if (room) {
      const review = `[...document.querySelectorAll('button')].find((b) =>
        b.textContent.replace(/\\s+/g, ' ').trim().endsWith('of ${filmId(name)}'))`;
      await until(page, review, "listed");
      const opened = performance.now();
      await page.js(`${review}.click()`);
      await until(page, "document.querySelector('.readout')?.dataset.frame === '0'", "first frame");
      values["open to first picture, s"] = (performance.now() - opened) / 1000;
      await until(
        page,
        "document.querySelector('.verdicts .primary')?.disabled === false",
        "ready",
      );
      values["open to all checked, s"] = (performance.now() - opened) / 1000;
    }
    await sleep(IDLE_MS);
    const app = realpathSync(join(electron, "../../.."));
    values["idle memory, MB"] = footprint(app, scratch);
    if (name !== "empty") {
      Object.assign(values, await playing(page, parts));
      Object.assign(values, await drag(page, parts));
      const after = footprint(app, scratch);
      // A drag that brought no picture did not load what a drag loads.
      const dragged = values["drag: tasks over 50 ms"] !== null;
      values["memory after the drag, MB"] = dragged ? after : null;
      Object.assign(values, await seeks(page, parts, random));
      // Last: the audio graph stays on the element.
      if (name !== "long" && name !== "proto-long") {
        // The room plays the format it opened on, which is the first.
        const heard =
          name === "proto"
            ? join(scratch, "proto/proto/media/film.webm")
            : (media(options, name)[0] as string);
        try {
          const timed = await keys(page, parts, heard, random);
          Object.assign(values, timed.values);
          silent = timed.silent;
        } catch (error) {
          // No sound to time: the rest of the run stands.
          Object.assign(values, keyValues([], [], KEY_PRESSES));
          notes.push(`Space not timed: ${(error as Error).message.split("\n")[0]}`);
        }
      }
    }
    const refused = await page.js<string[]>("window.__refused");
    values["policy refusals"] = refused.length;
    said = [...new Set([...page.said, ...refused, ...notes])];
    values["console errors and warnings"] = page.said.length;
    page.close();
  } finally {
    await stop();
  }
  const loads = [load, loadavg()[0] as number];
  return { target: name, run, load: Math.max(...loads), values, said, notes, silent };
}

const BUDGETS: Record<string, Budget> = {
  "drag: new pictures/s": [20, false],
  "seek: median, ms": [60, true],
  "seek: p95, ms": [150, true],
  "commits in 5 s of play": [0, true],
  "drag: frames over 16.7 ms, %": [1, true],
  "drag: tasks over 50 ms": [0, true],
  "space to picture: median, ms": [150, true],
  "space to picture: p95, ms": [250, true],
  "space to sound: median, ms": [150, true],
  "space to sound: p95, ms": [250, true],
  "idle memory, MB": [FOOTPRINT_BUDGET_MB, true],
  "memory after the drag, MB": [FOOTPRINT_BUDGET_MB, true],
  "open to first picture, s": [5, true],
  "policy refusals": [0, true],
  "seek: no picture in 8 s": [0, true],
  "space: presses unanswered": [0, true],
};

const TARGETS = [
  ...["empty", "tall", "tall-half", "tall-quarter", "one", "three", "long"],
  ...["proto", "proto-tall", "proto-half", "proto-long"],
];

/** Every input the targets need that is not there, so a run is refused before it starts. */
export function missingInputs(options: BenchOptions, targets: readonly string[]): string[] {
  const missing = new Set<string>();
  const need = (path: string | undefined, flag: string, inside = "") => {
    if (path === undefined) missing.add(`${flag} was not given`);
    else if (!existsSync(join(path, inside)))
      missing.add(`${flag}: nothing at ${join(path, inside)}`);
  };
  for (const target of targets) {
    if (target.startsWith("proto")) need(options.prototype, "--prototype", "index.html");
    if (target === "empty" || target === "proto") continue;
    const variant = variantOf(target);
    if (variant === "one" || variant === "three") {
      FORMATS.forEach((format, i) => {
        need(options.formats?.[i], `--formats (${format})`);
      });
    } else need(options.tall, "--tall");
  }
  return [...missing];
}

type Run = Awaited<ReturnType<typeof measureOnce>>;

/** The table's rows for one target's runs. */
export function rowsOf(
  name: string,
  runs: readonly Pick<Run, "values" | "load" | "notes" | "silent">[],
  asked: number,
): string[] {
  const shown = (v: number | null) => (v === null ? "-" : `${+v.toFixed(1)}`);
  const measures = [...new Set(runs.flatMap((r) => Object.keys(r.values)))];
  const rows = measures.map((measure) => {
    const each = runs.map((r) => ({ value: r.values[measure] ?? null, load: r.load }));
    const values = each.map((e) => e.value);
    const { mid, verdict } = judge(values, asked, BUDGETS[measure]);
    const listed = each.map((e) => `${shown(e.value)} (${e.load.toFixed(0)})`).join(", ");
    return `| ${name} | ${measure} | ${shown(mid)} | ${listed} | ${verdict} |`;
  });
  const notes = [...new Set(runs.flatMap((r) => r.notes))];
  if (runs.some((r) => r.silent)) {
    rows.push(...SOUND_ROWS.map((measure) => `| ${name} | ${measure} | no sound | | |`));
  }
  return [...rows, ...notes.map((note) => `| ${name} | note | ${note} | | |`)];
}

/** Measures the targets and prints their table. False when a target failed. */
export async function bench(options: BenchOptions): Promise<boolean> {
  const targets = options.only ?? TARGETS;
  for (const name of targets) {
    if (!TARGETS.includes(name)) throw new Error(`unknown target "${name}": ${TARGETS.join(", ")}`);
  }
  if (!Number.isInteger(options.runs) || options.runs < 1) {
    throw new Error("--runs takes a whole number, 1 or more");
  }
  const missing = missingInputs(options, targets);
  if (missing.length) throw new Error(`cannot start: ${missing.join("; ")}`);
  // Films, the engine's home and the prototype's pages are made afresh: only the media is kept.
  const scratch = join(options.work, "bench-scratch");
  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(join(scratch, "home"), { recursive: true });
  execFileSync("bun", ["run", "build"], { cwd: DESKTOP, stdio: ["ignore", "ignore", "inherit"] });
  const copy = mkdtempSync(join(tmpdir(), "fv-bench-"));
  const rows = ["| Target | Measure | Median of runs | Each run (1-min load) | Budget |"];
  rows.push("|---|---|---|---|---|");
  const clean = () => {
    removeElectronCopy(copy);
    rmSync(copy, { recursive: true, force: true });
    const lock = join(scratch, "home/engine.lock");
    // The engine the films run on is stopped by the PID in its own lock.
    if (!existsSync(lock)) return;
    try {
      process.kill(JSON.parse(readFileSync(lock, "utf8")).pid, "SIGTERM");
    } catch {}
  };
  // A run stopped from outside leaves no process, copy of Electron or temporary folder behind. All
  // of it in one synchronous step: whoever stops the run may not wait.
  const stopped = () => {
    for (const drop of running) drop();
    clean();
    process.exit(1);
  };
  process.once("SIGINT", stopped);
  process.once("SIGTERM", stopped);
  let failed = false;
  try {
    const electron = electronWithoutDockIcon(copy);
    for (const name of targets) {
      const runs: Run[] = [];
      const files: string[] = [];
      try {
        for (let run = 0; run < options.runs; run++) {
          const result = await measureOnce(options, scratch, name, electron, run);
          runs.push(result);
          appendFileSync(join(options.work, "results.jsonl"), `${JSON.stringify(result)}\n`);
          console.error(`${name} run ${run + 1}: load ${result.load.toFixed(1)}`);
        }
        if (name !== "empty" && name !== "proto") {
          for (const file of media(options, name)) {
            const size = mb(statSync(file).size).toFixed(1);
            files.push(`| ${name} | file ${file.split("/").at(-1)} | ${size} MB | | |`);
          }
        }
        rows.push(...rowsOf(name, runs, options.runs), ...files);
      } catch (error) {
        // The targets already measured keep their rows.
        failed = true;
        const why = (error as Error).message.split("\n")[0];
        rows.push(...rowsOf(name, runs, options.runs), `| ${name} | failed | ${why} | | |`);
        console.error(error);
      }
    }
  } finally {
    clean();
    process.off("SIGINT", stopped);
    process.off("SIGTERM", stopped);
  }
  const note =
    "Memory is summed over the app's own processes: not the engine, nor macOS's video decoder.";
  console.log([...rows, "", note].join("\n"));
  return !failed;
}
