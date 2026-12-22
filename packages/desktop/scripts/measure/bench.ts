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
  FOOTPRINT_BUDGET_MB,
  footprintOf,
  loudStarts,
  mb,
  median,
  newPicturesPerSecond,
  percentile,
  pidsInside,
  shareOver,
  sweep,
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

function ffmpeg(out: string, args: string[]) {
  if (existsSync(out)) return out;
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args, "-movflags", "+faststart", out], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  return out;
}

/** The files measured, made under `work/media` from the films named on the command line. */
function media(options: BenchOptions, name: string): string[] {
  const dir = join(options.work, "media");
  mkdirSync(dir, { recursive: true });
  const need = <T>(value: T | undefined, flag: string): T => {
    if (value === undefined) throw new Error(`${name} needs ${flag}`);
    return value;
  };
  const kept = (source: string, file: string) => {
    const out = join(dir, file);
    if (!existsSync(out)) clone(source, out);
    return out;
  };
  const tall = () => kept(need(options.tall, "--tall"), "tall.mp4");
  const spaced = (file: string, every: number, other: string[] = []) => {
    const g = Math.round(videoFacts(tall()).fps * every);
    const encode = [...ENCODE, ...other, "-g", `${g}`, "-c:a", "copy"];
    return ffmpeg(join(dir, file), ["-i", tall(), ...encode]);
  };
  if (name === "one" || name === "three") {
    const given = need(options.formats, "--formats");
    const files = FORMATS.map((f, i) => kept(need(given[i], `a ${f} file`), `multi-${f}.mp4`));
    return name === "one" ? files.slice(0, 1) : files;
  }
  if (name === "tall") return [tall()];
  if (name.endsWith("quarter")) return [spaced("tall-quarter.mp4", 0.25)];
  if (name.endsWith("half")) return [spaced("tall-half.mp4", 0.5)];
  // Fifteen minutes: a half-second encode over and over, copied, so it is one long file of it. At a
  // lower quality than the master, which keeps it near 1 GB.
  const half = spaced("long-piece.mp4", 0.5, ["-crf", "20"]);
  const list = join(dir, "long.txt");
  const times = Math.ceil(900 / videoFacts(half).seconds);
  writeFileSync(list, `file '${half}'\n`.repeat(times));
  return [ffmpeg(join(dir, "long.mp4"), ["-f", "concat", "-safe", "0", "-i", list, "-c", "copy"])];
}

const filmId = (name: string) => `bench-${name}`;

/** Takes no room on APFS, and is a file of its own: the engine serves no file with a second name. */
const clone = (from: string, to: string) => copyFileSync(from, to, constants.COPYFILE_FICLONE);

/** A film at its film gate, waiting, in the engine of `work/home`. */
async function film(options: BenchOptions, name: string, home: string) {
  const id = filmId(name);
  const dir = join(options.work, "films", id);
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
  const listed = join(options.work, "films.json");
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

/** The prototype over one of the measured files, or (`given` absent) over its own. */
function prototypePage(options: BenchOptions, name: string): string {
  if (!options.prototype) throw new Error(`${name} needs --prototype`);
  const dir = join(options.work, "proto", name);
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

/** The Electron processes to stop if this one is told to. */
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
  const signal = () => child.kill("SIGTERM");
  running.add(signal);
  const stop = async () => {
    running.delete(signal);
    if (child.exitCode === null && child.signalCode === null) {
      // Its stderr closes when the process is gone.
      const gone = new Promise((done) => child.stderr.on("close", done));
      child.kill("SIGTERM");
      await gone;
    }
    rmSync(temp, { recursive: true, force: true });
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
  return {
    "commits in 5 s of play": seen.commits,
    "hidden window: screen ticks/s": seen.ticks / 5,
    "hidden window: pictures/s in play": newPicturesPerSecond(seen.times, 5000),
  };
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
  return {
    "drag: new pictures/s": newPicturesPerSecond(seen.times, ms),
    // A 60 Hz frame is 16.7 ms; the clock jitters by under 1 ms.
    "drag: frames over 16.7 ms, %": shareOver(seen.gaps, 17.7) * 100,
    "drag: tasks over 50 ms": seen.tasks.length,
    "drag: longest task, ms": Math.max(0, ...seen.tasks),
  };
}

/** A click somewhere else on the track, timed to the first picture that differs. */
async function seeks(page: Page, parts: Parts, random: () => number) {
  const times: number[] = [];
  let unanswered = 0;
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
    if (ms === null) unanswered++;
    else times.push(ms);
    await sleep(100);
  }
  return {
    "seek: median, ms": median(times),
    "seek: p95, ms": percentile(times, 95),
    "seek: no picture in 8 s": unanswered,
  };
}

/** Space, timed to the first new picture and to the first sound above silence in the audio graph. */
async function keys(page: Page, parts: Parts, file: string, random: () => number) {
  const pcm = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "2000", "-f", "s16le", "-"],
    { maxBuffer: 1 << 28 },
  );
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 1);
  const starts = loudStarts(samples, 2000);
  if (starts.length === 0) throw new Error("the film is never loud: no sound to time");
  const seconds = samples.length / 2000;
  // The element's sound goes into a graph that is silent past the probe, so nothing is heard.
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
  const picture: number[] = [];
  const sound: number[] = [];
  for (let i = 0; i < KEY_PRESSES; i++) {
    await click(page, parts, (starts[Math.floor(random() * starts.length)] as number) / seconds);
    await sleep(700);
    await page.js(`(() => {
      const video = ${parts.video};
      document.activeElement?.blur();
      window.__key = new Promise((resolve) => {
        let from, seen, heard;
        const before = video.currentTime;
        const late = setTimeout(() => resolve({ picture: seen ?? null, sound: heard ?? null }), 5000);
        const both = () => {
          if (seen === undefined || heard === undefined) return;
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
  return {
    "space to picture: median, ms": median(picture),
    "space to picture: p95, ms": percentile(picture, 95),
    "space to sound: median, ms": median(sound),
    "space to sound: p95, ms": percentile(sound, 95),
    "space: presses unanswered": KEY_PRESSES * 2 - picture.length - sound.length,
  };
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

async function measureOnce(options: BenchOptions, name: string, electron: string, run: number) {
  const home = join(options.work, "home");
  const room = !name.startsWith("proto") && name !== "empty";
  if (room) await film(options, name, home);
  else await connect({ home });
  const url = name.startsWith("proto") ? prototypePage(options, name) : undefined;
  const values: Record<string, number> = {};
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
      await until(page, "document.querySelector('.engine-state')", "drawn");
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
    values["idle memory, MB"] = footprint(app, options.work);
    if (name !== "empty") {
      Object.assign(values, await playing(page, parts));
      Object.assign(values, await drag(page, parts));
      values["memory after the drag, MB"] = footprint(app, options.work);
      Object.assign(values, await seeks(page, parts, random));
      // Last: the audio graph stays on the element.
      const file = name === "proto" ? join(options.work, "proto/proto/media/film.webm") : undefined;
      if (name !== "long" && name !== "proto-long") {
        const heard = file ?? (media(options, name)[0] as string);
        // The room plays the format it opened on, which is the first.
        Object.assign(values, await keys(page, parts, heard, random));
      }
    }
    const refused = await page.js<string[]>("window.__refused");
    values["policy refusals"] = refused.length;
    said = [...new Set([...page.said, ...refused])];
    values["console errors and warnings"] = page.said.length;
    page.close();
  } finally {
    await stop();
  }
  const loads = [load, loadavg()[0] as number];
  return { target: name, run, load: Math.max(...loads), values, said };
}

const BUDGETS: Record<string, [limit: number, atMost: boolean]> = {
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
};

const TARGETS = [
  ...["empty", "tall", "tall-half", "tall-quarter", "one", "three", "long"],
  ...["proto", "proto-tall", "proto-half", "proto-long"],
];

export async function bench(options: BenchOptions): Promise<void> {
  const targets = options.only ?? TARGETS;
  for (const name of targets) {
    if (!TARGETS.includes(name)) throw new Error(`unknown target "${name}": ${TARGETS.join(", ")}`);
  }
  mkdirSync(join(options.work, "home"), { recursive: true });
  execFileSync("bun", ["run", "build"], { cwd: DESKTOP, stdio: ["ignore", "ignore", "inherit"] });
  const copy = mkdtempSync(join(tmpdir(), "fv-bench-"));
  const rows = ["| Target | Measure | Median of runs | Each run (1-min load) | Budget |"];
  rows.push("|---|---|---|---|---|");
  const clean = () => {
    removeElectronCopy(copy);
    rmSync(copy, { recursive: true, force: true });
    const lock = join(options.work, "home/engine.lock");
    // The engine the films run on is stopped by the PID in its own lock.
    if (!existsSync(lock)) return;
    try {
      process.kill(JSON.parse(readFileSync(lock, "utf8")).pid, "SIGTERM");
    } catch {}
  };
  // A run stopped from outside leaves no process and no copy of Electron behind.
  const stopped = () => {
    for (const signal of running) signal();
    clean();
    process.exit(1);
  };
  process.once("SIGINT", stopped);
  process.once("SIGTERM", stopped);
  try {
    const electron = electronWithoutDockIcon(copy);
    for (const name of targets) {
      const runs: Awaited<ReturnType<typeof measureOnce>>[] = [];
      for (let run = 0; run < options.runs; run++) {
        const result = await measureOnce(options, name, electron, run);
        runs.push(result);
        appendFileSync(join(options.work, "results.jsonl"), `${JSON.stringify(result)}\n`);
        console.error(`${name} run ${run + 1}: load ${result.load.toFixed(1)}`);
      }
      for (const measure of Object.keys(runs[0]?.values ?? {})) {
        const each = runs.map((r) => ({ value: r.values[measure] as number, load: r.load }));
        const mid = median(each.map((e) => e.value));
        const budget = BUDGETS[measure];
        const met = budget && (budget[1] ? mid <= budget[0] : mid >= budget[0]);
        const verdict = budget
          ? `${budget[1] ? "≤" : "≥"} ${budget[0]}: ${met ? "pass" : "over"}`
          : "";
        const listed = each.map((e) => `${+e.value.toFixed(1)} (${e.load.toFixed(0)})`).join(", ");
        rows.push(`| ${name} | ${measure} | ${+mid.toFixed(1)} | ${listed} | ${verdict} |`);
      }
    }
    for (const name of targets.filter((t) => t !== "empty" && t !== "proto")) {
      for (const file of media(options, name)) {
        const size = mb(statSync(file).size).toFixed(1);
        rows.push(`| ${name} | file ${file.split("/").at(-1)} | ${size} MB | | |`);
      }
    }
  } finally {
    clean();
    process.off("SIGINT", stopped);
    process.off("SIGTERM", stopped);
  }
  console.log(rows.join("\n"));
}
