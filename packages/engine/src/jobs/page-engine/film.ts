/**
 * Films one scene of a page: every picture of it, drawn in order by one browser, painted into the
 * stage and packed there by the video chip. The scene is always made whole and in a page opened for
 * it, so a scene made again is the one made before, whatever the page remembers.
 *
 * The browser's own screenshot of the picture in the middle is the witness: the way the page is
 * painted into the stage is young, and where it goes wrong nobody else would notice.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Exec } from "../../media/exec.ts";
import {
  AT_START,
  addressOf,
  discard,
  GaveUp,
  inBrowser,
  type OpenPage,
  PageStopped,
  secondOf,
} from "./browser.ts";
import { chromeFor } from "./chrome.ts";
import { STAGE_PAGE } from "./gate.ts";
import { TELL } from "./in-page.ts";
import { STAGE, type Staged, type Unlike } from "./stage.ts";

/** Near-lossless (ADR 003): the film is packed once more, by ffmpeg, when it is put together. */
const QUALITY = 14;
/** Pictures asked for at a time: asked for one by one, each costs 17 ms more. */
const TOGETHER = 10;
/** How long the chip may take for one picture, ms: it needs a few. */
const PACKING_MS = 20_000;
/** Two pictures that should be one may be clearly off in this share of their pixels, at most. */
const OFF_MAX = 0.01;
/** From here on a page looks different where it was opened: one that remembers nothing has 0. */
const OFF_SEEN = 0.0002;

/** Only for a film: Chrome else waits for the screen's next picture before it paints the stage. */
const UNHELD = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];

export interface SceneFilming {
  /** The page's own copy of the project: the browser can read all of it and nothing else. */
  root: string;
  /** The page in it. */
  page: string;
  /** The version of new pages the film pins. */
  version: string;
  w: number;
  h: number;
  fps: number;
  /** The pictures `[from, to)` of the page's clock. */
  from: number;
  to: number;
  /** The packed pictures go here, bare H.264: no times yet, and no file around them. */
  out: string;
  /** A folder to work in; nothing is left there. */
  scratch: string;
  limits?: { noPictureMs?: number } | undefined;
  /** Resolves once the browser may start, where `exec` has it wait for its turn. */
  turn?: Promise<void> | undefined;
}

/**
 * Films the scene once and says how many pictures it holds, with notes for a person who should
 * look at it. A page at fault ends in a `PageStopped`; a browser or chip that gave up in a
 * `BrowserGone` or `GaveUp`, which may go well another time.
 */
export async function filmScene(
  scene: SceneFilming,
  exec: Exec,
  progress: (fraction: number) => void,
): Promise<{ frames: number; notes: string[] }> {
  const { root, w, h, scratch, limits, turn } = scene;
  const chrome = chromeFor(scene.version);
  if (typeof chrome !== "string") throw new PageStopped(chrome.why);
  if (w % 4 || h % 2) {
    throw new PageStopped(
      `a video of ${w} x ${h} cannot be packed: give the format a width that divides by 4 and a ` +
        "height that divides by 2 in film.json",
    );
  }
  mkdirSync(scratch, { recursive: true });
  const work = mkdtempSync(join(scratch, "browser-"));
  const unheld: Exec = ([program = "", ...rest], options) =>
    exec([program, ...UNHELD, ...rest], options);
  try {
    return await inBrowser(
      { root, w, h, work, chrome, limits, stage: STAGE, turn },
      unheld,
      (browser) => filmed(scene, browser, progress),
    );
  } finally {
    discard(work);
  }
}

async function filmed(
  { page, w, h, fps, from, to, out, limits }: SceneFilming,
  browser: OpenPage,
  progress: (fraction: number) => void,
): Promise<{ frames: number; notes: string[] }> {
  const { ask, within, still } = browser;
  const drawn = await drawing(browser, fps);
  const middle = from + Math.floor((to - from) / 2);

  // The witness: the browser shows the page, with nothing of ours around it.
  await browser.open(page);
  const back = await runUp(browser, fps);
  const start = (picture: number) => Math.max(0, picture - back);
  await drawn(start(middle), () => ask(`__fvPage.before(${start(middle)}, ${middle}, ${fps})`));
  const witness = await drawn(middle, async () => {
    await browser.draw(middle / fps, true);
    return (await browser.screenshot()).toString("base64");
  });

  // The stage draws that one picture as well, before the hour a long scene may take.
  // Less than the page may stand still, so that the chip is not taken for the page.
  const packingMs = Math.min(PACKING_MS, (limits?.noPictureMs ?? PACKING_MS) / 2);
  const staged: Staged = { w, h, fps, quality: QUALITY, packingMs };
  const stage = async () => {
    await browser.load(STAGE_PAGE);
    await ask(`__fvStage.set(${JSON.stringify(staged)})`);
  };
  await within(stage(), still("window.ready"));
  const open = async () => {
    browser.at = AT_START;
    const opened = async () => {
      await ask(`__fvStage.open(${JSON.stringify(addressOf(page))})`);
      await browser.answered();
    };
    await within(opened(), still("window.ready"));
  };
  const before = (picture: number) =>
    drawn(start(picture), () => ask(`__fvStage.before(${start(picture)}, ${picture})`));
  await open();
  await before(middle);
  const seen = () => ask(`__fvStage.witness(${middle}, "${witness}")`);
  const notes = painted(await drawn(middle, seen), middle / fps);

  // Anew: what that picture left in the page would else be in the film.
  await open();
  await before(from);
  writeFileSync(out, "");
  let frames = 0;
  for (let at = from; at < to; at += TOGETHER) {
    const end = Math.min(to, at + TOGETHER);
    await drawn(at, async () => {
      await ask(`__fvStage.film(${at}, ${end}, ${middle})`);
      if (await browser.answered()) await ask("__fvStage.late()");
      const { count, video } = await ask(`__fvStage.take(${end === to})`);
      appendFileSync(out, Buffer.from(video, "base64"));
      frames = count;
      if (at <= middle && middle < end) {
        notes.push(...remembered(await ask("__fvStage.remembered()"), middle / fps));
      }
      // Chrome keeps a copy of each canvas in the page for every picture until it is swept.
      await browser.send("HeapProfiler.collectGarbage");
    });
    progress((end - from) / (to - from));
  }
  if (frames !== to - from) {
    throw new GaveUp(`the video chip gave back ${frames} of ${to - from} pictures`, "try again");
  }
  return { frames, notes };
}

const percent = (share: number) => `${(share * 100).toFixed(1)} %`;

/** Whether the stage paints the page as the browser shows it: stops, or notes. */
function painted({ share, spots }: Unlike, second: number): string[] {
  const mend = "look at the canvases and the clipped or blended parts there, and draw them simpler";
  if (share > OFF_MAX) {
    throw new PageStopped(
      `the film would not show the page as the browser does: at ${secondOf(second)}, ` +
        `${percent(share)} of the picture is clearly off: ${mend}`,
    );
  }
  if (spots === 0) return [];
  return [
    `at ${secondOf(second)} a part of the picture is not as the browser shows it: ` +
      `watch the film there, and if it is wrong, ${mend}`,
  ];
}

/** Whether the page draws a second as it does when it is opened there: stops, or notes. */
function remembered({ share }: Unlike, second: number): string[] {
  if (share <= OFF_SEEN) return [];
  const why =
    `the page looks different at ${secondOf(second)} when it starts there ` +
    `(${percent(Math.max(share, 0.001))} of the picture), as it remembers what it drew before: `;
  const mend =
    "draw each second from the second alone, or write how long the page has to run before one, " +
    "such as window.film = { before: 2 }";
  if (share > OFF_MAX) throw new PageStopped(why + mend);
  return [why + mend];
}

/**
 * How to wait for pictures that are drawn, from the first of them on: the browser is told which one
 * is begun, so that a stop can name it and each has the whole limit for itself.
 */
async function drawing(browser: OpenPage, fps: number) {
  await browser.send("Runtime.addBinding", { name: TELL });
  let next = 0;
  const now = (picture: number) => {
    browser.at = `at ${secondOf(picture / fps)}`;
  };
  browser.begun = (picture) => {
    // Any script of the page can tell this too, so only the picture that comes next counts.
    if (picture !== next) return false;
    next++;
    now(picture);
    return true;
  };
  return <T>(first: number, drawn: () => Promise<T>): Promise<T> => {
    next = first;
    now(first);
    return browser.within(drawn(), browser.still("window.draw"));
  };
}

/** How many pictures a page that remembers what it drew wants drawn before any that is kept. */
async function runUp(browser: OpenPage, fps: number): Promise<number> {
  const before = await browser.ask("window.film?.before ?? 0");
  if (typeof before === "number" && before >= 0) return Math.ceil(before * fps);
  throw new PageStopped(
    "the page's window.film.before is no number of seconds: write how long the page has to run " +
      "before a scene, such as window.film = { before: 2 }",
  );
}
