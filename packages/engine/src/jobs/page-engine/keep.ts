/**
 * Browsers that stay open for some minutes with a page of a film in them, so that the next look at
 * it takes the drawing alone: a page may take seconds to load. Whoever uses one holds a job's turn.
 *
 * The page reads its files from a copy that takes each one when it is asked for. Once one of them
 * is another in the film, the browser is ended and a new one loads the page: nothing of the old
 * page, and of what Chrome remembers of its files, is ever seen in the new one. A browser that
 * broke in any way, or whose work was cancelled, is ended too.
 *
 * None is kept past its few minutes, while this Mac is short of memory, where a job needs its
 * memory, or once the engine ends: each dies with the process that started it, however that ends.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { localExec, withSignal } from "../../media/exec.ts";
import { DEFAULT_HEADROOM, type Headroom } from "../headroom.ts";
import { type AskedCopy, askedCopy, type FilmBorder, pageBase } from "../page-copy.ts";
import { KEPT_GB } from "../peaks.ts";
import type { Idle } from "../scheduler.ts";
import { unpaintIn } from "../unpaint.ts";
import {
  discard,
  GaveUp,
  type OpenPage,
  PageStopped,
  type Running,
  startBrowser,
} from "./browser.ts";
import { chromeFor } from "./chrome.ts";
import { STAGE } from "./stage.ts";

/** How long a browser waits for its next use: a maker looks, changes something and looks again. */
const KEEP_MS = 3 * 60_000;
/** Browsers that wait at once: a page that is looked at, and the stage its drafts are drawn on. */
const KEPT = 2;
/** How often the memory of this Mac is looked at while one waits. */
const LOOK_MS = 10_000;

/** Which page is wanted, and by whom: one browser never serves two of these. */
export interface KeptFor {
  film: FilmBorder;
  /** The folder of the page: it can read all of it and nothing else. */
  project: string;
  /** The page in it. */
  page: string;
  version: string;
  w: number;
  h: number;
  /** The kind of the job: one shows the page itself, another framevise's stage with the page on it. */
  kind: string;
  limits?: { noPictureMs?: number } | undefined;
}

/** A browser for one use. */
export interface Kept {
  browser: OpenPage;
  /** The copy the page reads its files from: each as it was when it was asked for. */
  root: string;
  /** The page is open in it, as its files are now; whoever opens it says so. */
  open: boolean;
  /** The page says that it has to run before a second that counts, which takes a while. */
  runs?: boolean;
  /** It is not used again after this. */
  last: boolean;
}

export interface Keep extends Idle {
  /** Runs `use` with a browser for this page; `signal` ends both. */
  use<T>(wanted: KeptFor, signal: AbortSignal, use: (kept: Kept) => Promise<T>): Promise<T>;
  /** Ends all that wait; from then on none is kept. */
  close(): Promise<void>;
}

export interface KeepOptions {
  /** 0 keeps none. */
  keepMs?: number;
  headroom?: Partial<Headroom> | undefined;
  lookMs?: number;
}

interface One extends Kept {
  key: string;
  kind: string;
  running: Running;
  life: AbortController;
  files: Files;
  timer?: ReturnType<typeof setTimeout>;
}

/** The copy a browser reads, which the next one takes over. */
interface Files {
  scratch: string;
  copy: AskedCopy;
}

export function openKeep(options: KeepOptions = {}): Keep {
  const { keepMs = KEEP_MS, lookMs = LOOK_MS } = options;
  const headroom = { ...DEFAULT_HEADROOM, ...options.headroom };
  let idle: One[] = [];
  let closed = false;
  let watch: ReturnType<typeof setInterval> | undefined;

  /** Ends a browser; its files go too, or are given on. */
  const end = async (one: One, files: "gone" | "stay" = "gone") => {
    clearTimeout(one.timer);
    idle = idle.filter((other) => other !== one);
    if (idle.length === 0) {
      clearInterval(watch);
      watch = undefined;
    }
    await one.running.close();
    if (files === "gone") discard(one.files.scratch);
  };
  const free: Idle["free"] = async (gb, kind) => {
    const oldest = [...idle].sort((a, b) => Number(a.kind === kind) - Number(b.kind === kind));
    await Promise.all(oldest.slice(0, Math.ceil(gb / KEPT_GB)).map((one) => end(one)));
  };
  const freeAll = () => free(Number.POSITIVE_INFINITY, "");
  const look = async () => {
    const { freePct } = await headroom.read().catch(() => ({ freePct: 100 }));
    if (freePct < headroom.minFreePct) await freeAll();
  };

  const start = async (wanted: KeptFor, key: string, life: AbortController, files?: Files) => {
    const { page, version, w, h, limits } = wanted;
    const chrome = chromeFor(version);
    if (typeof chrome !== "string") throw new PageStopped(chrome.why);
    const { scratch, copy } = files ?? filesFor(wanted);
    try {
      // Before the browser: a page that may not be read is then said by itself.
      copy.take(page);
      const work = join(scratch, "browser");
      mkdirSync(work, { recursive: true });
      const root = join(scratch, "project");
      const opening = { root, w, h, work, chrome, limits, stage: STAGE };
      const running = await withSignal(life.signal, () =>
        startBrowser({ ...opening, fetch: copy.take }, localExec),
      );
      const { kind } = wanted;
      const own = { key, kind, running, life, files: { scratch, copy } };
      const one: One = { ...own, browser: running.page, root, open: false, last: false };
      // One that breaks while it waits is no longer there for the next.
      running.broken.catch(() => idle.includes(one) && void end(one));
      return one;
    } catch (e) {
      discard(scratch);
      throw e;
    }
  };

  return {
    async use(wanted, signal, use) {
      const { film, project, page, version, w, h, kind } = wanted;
      const key = JSON.stringify([
        film.root,
        film.dev,
        film.ino,
        project,
        page,
        version,
        w,
        h,
        kind,
      ]);
      signal.throwIfAborted();
      let one = idle.find((other) => other.key === key);
      if (one) {
        clearTimeout(one.timer);
        idle = idle.filter((other) => other !== one);
      }
      let life = one?.life ?? new AbortController();
      const stop = () => life.abort(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
      try {
        if (one && !one.files.copy.current()) {
          const { files } = one;
          await end(one, "stay");
          one = undefined;
          life = new AbortController();
          signal.throwIfAborted();
          one = await start(wanted, key, life, files);
        }
        one ??= await start(wanted, key, life);
        const out = await Promise.race([use(one), one.running.broken]);
        signal.removeEventListener("abort", stop);
        if (closed || keepMs === 0 || one.last || life.signal.aborted) {
          await end(one);
          return out;
        }
        const waits = one;
        waits.timer = setTimeout(() => void end(waits), keepMs);
        waits.timer.unref();
        idle.push(waits);
        watch ??= setInterval(() => void look(), lookMs);
        watch.unref();
        const [oldest] = idle;
        if (idle.length > KEPT && oldest) void end(oldest);
        void look();
        return out;
      } catch (e) {
        if (one) await end(one);
        // A file the page asks for and does not get stops it, and may be there as one left out.
        const leftOut = one?.files.copy.leftOut();
        if (leftOut === undefined || !(e instanceof PageStopped) || e instanceof GaveUp) throw e;
        throw new PageStopped(`${e.message}; ${leftOut}`);
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
    memGb: () => idle.length * KEPT_GB,
    free,
    async close() {
      closed = true;
      await freeAll();
    },
  };
}

/** A new copy of the page's folder that takes a file once the page asks for it. */
function filesFor({ film, project, page }: KeptFor): Files {
  const scratch = mkdtempSync(join(pageBase(), "fv-kept-"));
  const root = join(scratch, "project");
  const held = realpathSync.native(scratch);
  const { take, current, leftOut } = askedCopy(film, { project, composition: page }, root, held);
  let painted = false;
  return {
    scratch,
    copy: {
      take(name) {
        take(name);
        if (name !== page || painted) return;
        // The same that is added to the page of a whole copy.
        unpaintIn(root, page, "none", held);
        painted = true;
      },
      current() {
        const is = current();
        if (!is) painted = existsSync(join(root, page));
        return is;
      },
      leftOut,
    },
  };
}
