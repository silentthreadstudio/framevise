/** One take: a headless browser on a paused clock runs a tape over a copy of the film's `app/`. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Browser, chromium } from "playwright-core";
import {
  type CaptureInput,
  type CaptureOutput,
  Tape,
  TapeStep,
} from "../../../packages/spec/src/workers/capture.ts";
import { openEditor } from "./editor.ts";
import { type EndingsWindow, keepPaint, prepareEndings } from "./endings.ts";
import { copyApp, overlaps } from "./folders.ts";
import { prepareFrames } from "./frames.ts";
import { type Gate, openGate } from "./gate.ts";
import { MARK, prepareDocument } from "./init.ts";
import { hashFolder, sha256, watchMemory } from "./measure.ts";
import { prepareMotion } from "./motion.ts";
import { Navigation } from "./navigation.ts";
import { watchParts } from "./parts.ts";
import { seeded } from "./rhythm.ts";
import { prepareScrolls } from "./scrolls.ts";
import { fileIn, ORIGIN, PACKAGES, type Site, serve } from "./site.ts";
import { prepareSmil } from "./smil.ts";
import { type Mark, runStep, type StepContext } from "./steps.ts";
import { type Rig, round, Take } from "./take.ts";
import { prepareTransitions } from "./transitions.ts";

const version = (name: string): string =>
  JSON.parse(readFileSync(join(PACKAGES, name, "package.json"), "utf8")).version;

/** The page's date at the first frame is this plus ten minutes and the warm-up: the same always. */
const EPOCH = Date.parse("2026-01-01T12:00:00Z");
/** What the page's `performance.now()` reads as it loads, in every take. */
const CLOCK_START_MS = 1000;
/** D89: the smallest capital a phone shows well, on a frame 1080 wide. */
export const MIN_CAP_PX = 40;
/** Generous: a 60 s hold at full scale on a busy machine still fits. */
const STEP_LIMIT_MS = 300_000;

const NO_TRANSITION =
  "the page's view transition is not shown: a take has the page as it is before and after it";

const UNTIMED =
  "an animation or transition in a sandboxed frame or a frame of another origin is not shown: " +
  "it was ended at once";
/** What a document the recorder cannot reach writes on the console when it has one. */
const APART_TRANSITION = `${MARK}view-transition`;
const SMOOTH =
  "the page's smooth scroll is not shown: a take has it jump at once; to show it moving, scroll " +
  "a step on each requestAnimationFrame";
const SMOOTH_SCROLL = `${MARK}smooth-scroll`;

export const INSTALL_HINT =
  "the browser is not installed; run `bun run --cwd workers/capture browser` (about 110 MB, " +
  "Google Chrome's terms apply)";

export interface CaptureOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number, message: string) => void;
}

/** Launches the headless shell. Its only road out is the worker's gate. */
async function launch(proxy: Gate["proxy"]): Promise<Browser> {
  try {
    return await chromium.launch({
      headless: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      proxy,
      args: [
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        // Repaint whole tiles. Redrawing only what changed leaves a rounded corner a few shades
        // apart from take to take, depending on which changes landed in one paint.
        "--disable-partial-raster",
        "--disable-checker-imaging",
        // The compositor would run an animation of its own accord before the timeline's standstill
        // reached it, and a frame would catch it on the way.
        "--disable-threaded-animation",
        // A smooth scroll runs on a clock of the browser's that nothing can set (`scrolls.ts`).
        "--disable-smooth-scrolling",
      ],
    });
  } catch (error) {
    if (String(error).includes("Executable doesn't exist")) throw new Error(INSTALL_HINT);
    throw error;
  }
}

/** The names a step goes by in an error: its number from 1 and what it does. */
export function stepName(step: unknown, index: number): string {
  return `step ${index + 1} (${String((step as { do?: unknown })?.do)})`;
}

/** Why a tape's steps are refused, naming the first bad one; undefined when they all parse. */
export function badStep(steps: readonly unknown[]): string | undefined {
  for (const [i, step] of steps.entries()) {
    const parsed = TapeStep.safeParse(step);
    if (parsed.success) continue;
    const issue = parsed.error.issues[0];
    const why =
      issue?.path[0] === "do"
        ? "there is no such step"
        : `${issue?.path.join(".")}: ${issue?.message}`;
    return `${stepName(step, i)}: ${why}`;
  }
  return undefined;
}

/** Why a tape's `answerMs` is refused, naming the first bad address; undefined when it parses. */
export function badAnswer(answers: unknown): string | undefined {
  if (answers === undefined) return undefined;
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
    return 'answerMs: write it as addresses and their milliseconds, as {"/find?q=c": 900}';
  }
  for (const [url, ms] of Object.entries(answers)) {
    if (Tape.shape.answerMs.safeParse({ [url]: ms }).success) continue;
    const why = url.startsWith("/")
      ? `${JSON.stringify(ms)} is not a whole number of milliseconds from 1 to 60000`
      : "an address is a path and query, starting with /";
    return `answerMs "${url}": ${why}`;
  }
  return undefined;
}

/** Runs `work` and fails with `name` when it throws, overruns or the take is stopped. */
async function guarded<T>(
  name: string,
  limitMs: number,
  signal: AbortSignal | undefined,
  site: {
    blocked(): string | undefined;
    stuck(ms: number): { server: string | undefined; request: string | undefined };
    /** The page the film is on; undefined before there is one. */
    page(): string | undefined;
    navigating(): string | undefined;
    /** The real time of the last frame; 0 before the first. */
    shotAt(): number;
    refused(): string | undefined;
    /** What the take was last waiting for. */
    waiting(): string | undefined;
  },
  work: () => Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let stop: (() => void) | undefined;
  /**
   * A step that was still taking frames was only too long. Of one that had stopped, what had not
   * come back is named, and `server.mjs` only when that is a call to it.
   */
  const overran = () => {
    if (Date.now() - site.shotAt() < Math.min(5000, limitMs / 2)) {
      return new Error(
        `did not finish in its time: it was still taking frames at ${limitMs} ms, the tape's ` +
          "limitMs; raise limitMs",
      );
    }
    const { server, request } = site.stuck(Math.min(1000, limitMs / 2));
    const page = site.page();
    let cause: string | undefined;
    if (server) cause = `still waiting for ${server} (server.mjs has not answered it)`;
    else if (request) {
      cause =
        `still waiting for ${request} (a shared worker's request, or one a web worker never ` +
        "reads, never finishes: fetch it from the page instead)";
    } else if (page) {
      cause =
        `the page at ${page} never came to rest; look in app/ for a loop that does not end, a ` +
        "reload, or a request sent again on every answer. The take was waiting for " +
        (site.waiting() ?? "the page to load");
    }
    const why = [site.navigating(), cause].filter(Boolean).join(", ");
    return new Error(`ran past its limit of ${limitMs} ms${why ? `: ${why}` : ""}`);
  };
  const cut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(overran()), limitMs);
    stop = () => reject(new Error("the take was stopped"));
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
  const fail = (why: string) => new Error(`${name}: ${why}`);
  try {
    const running = work();
    // It goes on failing after a limit, once the browser closes; only the first error is told.
    running.catch(() => {});
    const result = await Promise.race([running, cut]);
    const blocked = site.blocked();
    if (blocked) throw new Error(`blocked a request to ${blocked}`);
    return result;
  } catch (error) {
    const blocked = site.blocked();
    const message = error instanceof Error ? error.message : String(error);
    // A refusal is known before the requests it goes on to make, so it is what is always said.
    throw fail(site.refused() ?? (blocked ? `blocked a request to ${blocked}` : message));
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
  }
}

export async function capture(
  input: CaptureInput,
  options: CaptureOptions = {},
): Promise<CaptureOutput> {
  const started = performance.now();
  const { tape } = input;
  const appSource = resolve(input.app);
  const out = resolve(input.outDir);
  const editorPath = tape.editor.file.split("/").map(encodeURIComponent).join("/");
  if (!fileIn(appSource, editorPath)) {
    throw new Error(`editor.file: app/ has no file ${tape.editor.file}`);
  }
  if (!fileIn(appSource, "index.html")) throw new Error("app: there is no index.html");
  // Before anything is written or removed: the output must be nowhere near the film's files.
  if (overlaps(appSource, out)) {
    throw new Error("outDir: it overlaps the app folder; give the take a folder of its own");
  }

  mkdirSync(out, { recursive: true });
  const paths = {
    frames: join(out, "frames.noindex"),
    framesLog: join(out, "frames.json"),
    events: join(out, "events.json"),
    marks: join(out, "marks.json"),
    meta: join(out, "meta.json"),
  };
  const savedDir = join(out, "saved");
  // What an earlier take left here, a killed one's copy of the app included.
  const stale = readdirSync(out).filter((name) => name.startsWith(".app-"));
  for (const path of [...Object.values(paths), savedDir, ...stale.map((n) => join(out, n))]) {
    rmSync(path, { recursive: true, force: true });
  }
  mkdirSync(paths.frames);
  const app = mkdtempSync(join(out, ".app-"));

  const peakMemory = watchMemory();
  const limit = tape.limitMs ?? STEP_LIMIT_MS;
  let site: Site | undefined;
  let browser: Browser | undefined;
  let gate: Gate | undefined;
  let navigation: Navigation | undefined;
  let take: Take | undefined;
  const onFilmClock = tape.motion !== "instant";
  let apartTransition = false;
  let smooth = false;
  const run = <T>(name: string, work: () => Promise<T>) =>
    guarded(
      name,
      limit,
      options.signal,
      {
        blocked: () => gate?.blocked(),
        stuck: (ms) => site?.stuck(ms) ?? { server: undefined, request: undefined },
        page: () => navigation?.page(),
        navigating: () => navigation?.waiting(),
        shotAt: () => take?.shotAt ?? 0,
        refused: () => navigation?.refusal(),
        waiting: () => take?.waiting,
      },
      work,
    );

  try {
    copyApp(appSource, app);
    const road = await openGate();
    gate = road;
    const launching = launch(road.proxy);
    // A stop during the launch still closes what the launch brings.
    launching.then((b) => (browser = b)).catch(() => {});
    const chrome = await run("launch", () => launching);
    let saved: string | null = null;
    const pageErrors: string[] = [];

    const loaded = await run("load", async () => {
      const context = await chrome.newContext({
        viewport: tape.viewport,
        deviceScaleFactor: tape.scale,
        serviceWorkers: "block",
      });
      await road.greet(context);
      site = await serve(context, app, tape.editor.file, road, {
        onCall: (call, sent) => take?.event("request", call, sent).id,
        onEnd: (request, end) => take?.end(request, end),
        onDocument: async (document) => navigation?.hold(document),
        onSave(text) {
          saved = join(savedDir, tape.editor.file);
          mkdirSync(dirname(saved), { recursive: true });
          writeFileSync(saved, text);
          take?.event("save", { sha256: sha256(text) });
        },
      });
      const page = await context.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => {
        if (message.text() === APART_TRANSITION) apartTransition = true;
        if (message.text() === SMOOTH_SCROLL) smooth = true;
      });
      // CSS animations and transitions stand still; the take moves them (`endings.ts`).
      const animations = await context.newCDPSession(page);
      await animations.send("Animation.setPlaybackRate", { playbackRate: 0 });
      await context.addInitScript(keepPaint);
      // Never `clock.install`: it lets the clock run on real time until it is paused, and every
      // document made later adds that real time to its `performance.now()`. Paused by its first
      // call, the clock moves only when told to. The first pause sets `performance.timeOrigin`;
      // the second sets the date the page loads at.
      await page.clock.pauseAt(EPOCH);
      await page.clock.runFor(CLOCK_START_MS);
      await page.clock.pauseAt(EPOCH + 600_000);
      await context.addInitScript(prepareDocument, [tape.seed, MARK] as [number, string]);
      await context.addInitScript(prepareTransitions, APART_TRANSITION);
      await context.addInitScript(prepareScrolls, SMOOTH_SCROLL);
      if (onFilmClock) {
        await context.addInitScript(prepareMotion);
        await context.addInitScript(prepareFrames);
      }
      await context.addInitScript(prepareSmil);
      await context.addInitScript(prepareEndings);
      await page.goto(`${ORIGIN}/_rig/screen.html`);
      const capHeight = await openEditor(page, tape.editor.file, tape.editor.fontSize);
      const capPx = round((capHeight * 1080) / tape.viewport.width);
      if (capPx < MIN_CAP_PX) {
        throw new Error(
          `editor.fontSize: capitals are ${capPx} px on a frame 1080 wide; ` +
            `${MIN_CAP_PX} is the least`,
        );
      }
      // Each load the rig makes of the page is counted, to tell it from the page's own navigations.
      await page.evaluate(() => {
        const screen = window as unknown as { rig: Rig; __loads?: number };
        const load = screen.rig.load;
        screen.rig.load = () => {
          screen.__loads = (screen.__loads ?? 0) + 1;
          return load();
        };
      });
      navigation = await Navigation.watch(page, road.blocked);
      const parts = await watchParts(page);
      // A page that sends the visitor on at once is followed to where it stops.
      await navigation.arrive(page.evaluate(() => (window as unknown as { rig: Rig }).rig.load()));
      await navigation.run(() => page.clock.runFor(500));
      await navigation.arrive();
      const mouse: [number, number] = [tape.viewport.width * 0.8, tape.viewport.height * 0.9];
      await page.mouse.move(...mouse);
      return { page, mouse, capPx, parts };
    });

    const t = new Take(
      loaded.page,
      site as unknown as Site,
      tape.fps,
      paths.frames,
      loaded.mouse,
      tape.answerMs,
      navigation,
      tape.editor.file,
      onFilmClock,
      loaded.parts,
    );
    take = t;
    if (navigation) navigation.film = t;
    // Nothing asked for the first load, so it has a line only when it ended at another address.
    const landed = navigation?.page();
    if (landed && landed !== "/") {
      const status = navigation?.status();
      t.event("navigate", { method: "GET", url: "/", status, shown: landed });
    }
    const marks: Record<string, Mark> = {};
    const context: StepContext = { take: t, random: seeded(tape.seed), marks };
    await run("load", () => t.advance(0));
    for (const [i, step] of tape.steps.entries()) {
      const name = stepName(step, i);
      await run(name, () => runStep(context, step));
      options.onProgress?.((i + 1) / tape.steps.length, name);
    }

    // A web worker sends in real time: whatever it has on the way is given a moment to arrive.
    await run("end", () => new Promise((done) => setTimeout(done, 500)));

    const unhonoured = t.unhonoured();
    if (unhonoured) throw new Error(unhonoured);
    const events = t.log();
    writeFileSync(paths.framesLog, `${JSON.stringify(t.frames)}\n`);
    writeFileSync(paths.events, `${JSON.stringify(events, null, 1)}\n`);
    writeFileSync(paths.marks, `${JSON.stringify(marks, null, 1)}\n`);
    const transitioned =
      apartTransition ||
      (await loaded.page.evaluate(
        () => (window as unknown as EndingsWindow).__ends?.transitioned === true,
      ));
    const notShown = [
      ...(transitioned ? [NO_TRANSITION] : []),
      ...(t.untimed ? [UNTIMED] : []),
      ...(smooth ? [SMOOTH] : []),
    ];
    for (const line of notShown) process.stderr.write(`${line}\n`);

    const size = {
      width: Math.round(tape.viewport.width * tape.scale),
      height: Math.round(tape.viewport.height * tape.scale),
    };
    const plate = hashFolder(paths.frames);
    const fileHash = (path: string) => sha256(readFileSync(path));
    const wallMs = performance.now() - started;
    const meta = {
      versions: {
        browser: chrome.version(),
        playwright: version("playwright-core"),
        monaco: version("monaco-editor"),
        node: process.versions.node,
      },
      fps: tape.fps,
      frames: t.frame,
      duration: t.now / 1000,
      viewport: tape.viewport,
      scale: tape.scale,
      ...size,
      capHeightPx: loaded.capPx,
      pageErrors,
      ...(notShown.length > 0 ? { notShown } : {}),
      hashes: {
        app: hashFolder(appSource).sha256,
        frames: sha256(t.frameHashes.join("\n")),
        framesLog: fileHash(paths.framesLog),
        events: fileHash(paths.events),
        marks: fileHash(paths.marks),
        saved: saved ? fileHash(saved) : null,
      },
      measured: {
        plateBytes: plate.bytes,
        wallSeconds: round(wallMs / 1000),
        msPerFrame: round(wallMs / t.frame),
        screenshotMsPerFrame: round(t.screenshotMs / t.frame),
        peakRssMb: null as number | null,
      },
    };
    meta.measured.peakRssMb = peakMemory();
    writeFileSync(paths.meta, `${JSON.stringify(meta, null, 1)}\n`);

    return { ...paths, frameCount: t.frame, fps: tape.fps, ...size, saved };
  } finally {
    peakMemory();
    await browser?.close().catch(() => {});
    await site?.close().catch(() => {});
    gate?.close();
    rmSync(app, { recursive: true, force: true });
  }
}
