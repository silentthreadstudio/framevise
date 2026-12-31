/**
 * Films one scene of a page: every picture of it, drawn in order by one browser, painted into the
 * stage and packed there by the video chip. The scene is always made whole and in a page opened for
 * it, so a scene made again is the one made before, whatever the page remembers.
 *
 * The browser's own screenshot of the picture in the middle is the witness: the way the page is
 * painted into the stage is young, and where it goes wrong nobody else would notice. A draft has
 * none: it is looked at once and thrown away, and it may be drawn by a browser that is kept.
 *
 * Or it only looks at some pictures of the page (`lookAt`), to tell whether a film made of it
 * before still shows them.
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
import type { Kept } from "./keep.ts";
import { alike, markBytes } from "./marks.ts";
import { drawing, runUp } from "./run-up.ts";
import { STAGE, type Staged, type Unlike } from "./stage.ts";

/** Near-lossless (ADR 003): the film is packed once more, by ffmpeg, when it is put together. */
const QUALITY = 14;
/** A draft is packed once and thrown away: a third of the size, and still clear to look at. */
const DRAFT_QUALITY = 24;
/** Pictures asked for at a time: asked for one by one, each costs 17 ms more. */
const TOGETHER = 10;
/** How long the chip may take for one picture, ms: it needs a few. */
const PACKING_MS = 20_000;
/** Two pictures that should be one may be clearly off in this share of their pixels, at most. */
const OFF_MAX = 0.01;
/** Seconds: a scene up to this long is held against its witness as it is made, and not before. */
const SHORT_S = 10;
/** From here on a page looks different where it was opened: one that remembers nothing has 0. */
const OFF_SEEN = 0.0002;

/** A page on the stage. */
interface Shown {
  /** The page in its copy of the project. */
  page: string;
  w: number;
  h: number;
  fps: number;
  limits?: { noPictureMs?: number } | undefined;
}

/** A page on the stage of a browser of its own. */
interface Staging extends Shown {
  /** The page's own copy of the project: the browser can read all of it and nothing else. */
  root: string;
  /** The version of new pages the film pins. */
  version: string;
  /** A folder to work in; nothing is left there. */
  scratch: string;
  /** Resolves once the browser may start, where `exec` has it wait for its turn. */
  turn?: Promise<void> | undefined;
}

interface Filmed extends Shown {
  /** The pictures `[from, to)` of the page's clock. */
  from: number;
  to: number;
  /** Set for a draft: the size of its pictures, of a page laid out at `w` x `h` all the same. */
  draft?: { w: number; h: number } | undefined;
  /** The packed pictures go here, bare H.264: no times yet, and no file around them. */
  out: string;
  /** Set to have every picture marked, so that another day's page can be held against it. */
  marks?: true | undefined;
}

export interface SceneFilming extends Staging, Filmed {}

export interface FilmedScene {
  frames: number;
  /** For a person who should look at it. */
  notes: string[];
  /** The mark of each picture, one after the other, where they were asked for. */
  marks: Buffer;
  /** The files the page read, by their paths in the copy. */
  read: string[];
}

/** Pictures of a page as they were once, each later than the one before. */
export interface Seen {
  pictures: readonly number[];
  marks: readonly Buffer[];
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
): Promise<FilmedScene> {
  return onStage(scene, exec, (browser) => filmed(scene, { browser, open: false }, progress));
}

/**
 * Looks at some pictures of the page in a browser that is kept, those of each of `stretches` after those of the one before,
 * and tells which stretches still look the same. One that does not is not looked at any further.
 * It ends as a filming does where the page is at fault.
 */
export async function lookAt(
  scene: Shown,
  stretches: readonly Seen[],
  kept: Kept,
): Promise<{ same: boolean[]; read: string[] }> {
  return compared(scene, stretches, kept);
}

/** Films a draft in a browser that is kept: `filmScene` for one that nobody keeps. */
export async function filmDraft(
  scene: Filmed & { draft: { w: number; h: number } },
  kept: Kept,
  progress: (fraction: number) => void,
): Promise<FilmedScene> {
  checkSize(scene);
  return filmed(scene, kept, progress);
}

function checkSize({ w, h }: Shown): void {
  if (w % 4 === 0 && h % 2 === 0) return;
  throw new PageStopped(
    `a video of ${w} x ${h} cannot be packed: give the format a width that divides by 4 and a ` +
      "height that divides by 2 in film.json",
  );
}

/** Runs `use` with a browser that has the stage, which is gone when this ends. */
async function onStage<T>(
  scene: Staging,
  exec: Exec,
  use: (browser: OpenPage) => Promise<T>,
): Promise<T> {
  const { root, w, h, scratch, limits, turn } = scene;
  const chrome = chromeFor(scene.version);
  if (typeof chrome !== "string") throw new PageStopped(chrome.why);
  checkSize(scene);
  mkdirSync(scratch, { recursive: true });
  const work = mkdtempSync(join(scratch, "browser-"));
  try {
    return await inBrowser({ root, w, h, work, chrome, limits, stage: STAGE, turn }, exec, use);
  } finally {
    discard(work);
  }
}

/** Sets the stage, and gives what opens the page on it, anew where it was open. */
async function staged(
  { page, w, h, fps, limits, draft, marks }: Shown & Pick<Filmed, "draft" | "marks">,
  on: Stage,
): Promise<() => Promise<void>> {
  const { browser } = on;
  const { ask, within, still } = browser;
  browser.at = AT_START;
  // Less than the page may stand still, so that the chip is not taken for the page.
  const packingMs = Math.min(PACKING_MS, (limits?.noPictureMs ?? PACKING_MS) / 2);
  const wanted: Staged = {
    ...{ ...(draft ?? { w, h }), page: { w, h }, draft: draft !== undefined },
    ...{ fps, quality: draft ? DRAFT_QUALITY : QUALITY, packingMs, marks: marks === true },
  };
  const stage = async () => {
    if (!on.open) await browser.load(STAGE_PAGE);
    await ask(`__fvStage.set(${JSON.stringify(wanted)})`);
  };
  await within(stage(), still("window.ready"));
  return async () => {
    browser.at = AT_START;
    const opened = async () => {
      await ask(`__fvStage.open(${JSON.stringify(addressOf(page))})`);
      await browser.answered();
    };
    await within(opened(), still("window.ready"));
    on.open = true;
  };
}

/** A browser with the stage; `open` where the page stands on it already. */
type Stage = Pick<Kept, "browser" | "open">;

async function filmed(
  scene: Filmed,
  on: Stage,
  progress: (fraction: number) => void,
): Promise<FilmedScene> {
  const { page, fps, from, to, out, draft } = scene;
  const { browser } = on;
  const { ask } = browser;
  const used = on.open;
  const drawn = await drawing(browser, fps);
  const middle = from + Math.floor((to - from) / 2);

  let back = 0;
  const start = (picture: number) => Math.max(0, picture - back);
  // The witness: the browser shows the page, with nothing of ours around it.
  const witnessed = async () => {
    await browser.open(page);
    back = await runUp(browser, fps);
    await drawn(start(middle), middle, () =>
      ask(`__fvPage.before(${start(middle)}, ${middle}, ${fps})`),
    );
    return drawn(middle, middle + 1, async () => {
      await browser.draw(middle / fps, true);
      return (await browser.screenshot()).toString("base64");
    });
  };
  const witness = draft ? undefined : await witnessed();

  // A draft made with a page that was drawn before is told by its first picture whether it can be.
  const open = await staged(used ? { ...scene, marks: true } : scene, on);
  const before = (picture: number) =>
    drawn(start(picture), picture, () => ask(`__fvStage.before(${start(picture)}, ${picture})`));
  const notes: string[] = [];
  /** Holds the picture in the middle, of a page that starts there, against the witness. */
  const judged = async () => {
    await open();
    await before(middle);
    const seen = () => ask(`__fvStage.witness(${middle}, "${witness}")`);
    notes.push(...painted(await drawn(middle, middle + 1, seen), middle / fps));
  };
  const remembers = async () =>
    notes.push(...remembered(await ask("__fvStage.remembered()"), middle / fps));
  // Before the hour a long scene may take; a short one is made by the time this would have told.
  const first = witness !== undefined && to - from > SHORT_S * fps;
  if (first) await judged();

  // Anew: what that picture left in the page would else be in the film.
  if (!used) await open();
  if (draft) back = await runUp(browser, fps, "__fvStage.back()");
  await before(from);
  writeFileSync(out, "");
  let frames = 0;
  let doubt = false;
  const seen: Buffer[] = [];
  for (let at = from; at < to; at += TOGETHER) {
    const end = Math.min(to, at + TOGETHER);
    await drawn(at, end, async () => {
      await ask(`__fvStage.film(${at}, ${end}, ${witness ? middle : -1})`);
      if (await browser.answered()) await ask("__fvStage.late()");
      const { count, video, marks } = await ask(`__fvStage.take(${end === to})`);
      appendFileSync(out, Buffer.from(video, "base64"));
      seen.push(Buffer.from(marks, "base64"));
      frames = count;
      if (witness && at <= middle && middle < end) {
        if (first) await remembers();
        else {
          // The film's own picture is the browser's: then it is painted well, and remembers nothing.
          const { share, spots }: Unlike = await ask(`__fvStage.shows("${witness}")`);
          doubt = share > OFF_SEEN || spots > 0;
        }
      }
      // Chrome keeps a copy of each canvas in the page for every picture until it is swept.
      await browser.send("HeapProfiler.collectGarbage");
    });
    progress((end - from) / (to - from));
  }
  if (frames !== to - from) {
    throw new GaveUp(`the video chip gave back ${frames} of ${to - from} pictures`, "try again");
  }
  if (doubt) {
    // Which of the two it is, only a page that starts there tells.
    await judged();
    await remembers();
  }
  const marks = Buffer.concat(seen);
  if (used) {
    const look = () => ask(`__fvStage.look([${from}], ${back})`);
    const again = await drawn(start(from), from + 1, look);
    if (!alike(Buffer.from(again.marks, "base64"), marks.subarray(0, marks.length / frames))) {
      // It shows what was drawn before the draft: made once more, by a page that drew nothing.
      on.open = false;
      return filmed(scene, on, progress);
    }
  }
  return { frames, notes, marks, read: browser.read() };
}

async function compared(
  scene: Shown,
  stretches: readonly Seen[],
  on: Stage,
): Promise<{ same: boolean[]; read: string[] }> {
  const { w, h, fps } = scene;
  const { browser } = on;
  const { ask, still } = browser;
  const used = on.open;
  await browser.send("Runtime.addBinding", { name: TELL });
  const open = await staged(scene, on);
  if (!used) await open();
  const before = await browser.within(ask("__fvStage.back()"), still("window.film"));
  // What is wrong with it is said when the page is filmed.
  if (!(typeof before === "number" && before >= 0)) {
    return { same: stretches.map(() => false), read: browser.read() };
  }
  const back = Math.ceil(before * fps);
  const size = markBytes(w, h);
  let last = -1;
  /** The marks of these pictures, which are asked for together. */
  const look = async (pictures: readonly number[]): Promise<Buffer> => {
    const end = pictures.at(-1) ?? 0;
    // Any script of the page can tell this too, so it has to go on, and only as far as asked.
    browser.begun = (picture) => {
      if (!(picture > last && picture <= end)) return false;
      last = picture;
      browser.at = `at ${secondOf(picture / fps)}`;
      return true;
    };
    browser.at = `at ${secondOf((pictures[0] ?? 0) / fps)}`;
    const seen = async () => {
      const { marks } = await ask(`__fvStage.look(${JSON.stringify(pictures)}, ${back})`);
      if (await browser.answered()) await ask("__fvStage.late()");
      await browser.send("HeapProfiler.collectGarbage");
      return Buffer.from(marks, "base64");
    };
    return browser.within(seen(), still("window.draw"));
  };
  const looksSame = async ({ pictures, marks }: Seen) => {
    // One alone at first: where all of the page is new, that is all it takes.
    for (let at = 0; at < pictures.length; at += at === 0 ? 1 : TOGETHER) {
      const some = pictures.slice(at, at === 0 ? 1 : at + TOGETHER);
      const now = await look(some);
      const as = (i: number) => now.subarray(i * size, (i + 1) * size);
      if (!some.every((_, i) => alike(as(i), marks[at + i] ?? Buffer.alloc(0)))) return false;
    }
    return true;
  };
  const same: boolean[] = [];
  for (const stretch of stretches) same.push(await looksSame(stretch));
  return { same, read: browser.read() };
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
