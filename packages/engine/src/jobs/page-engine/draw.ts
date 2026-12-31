/**
 * Draws seconds of a new page: plain HTML that sets `window.ready` (a promise) and
 * `window.draw(second)`. Each picture is the browser's own screenshot, drawn by the graphics chip
 * as the film is, and drawn twice in two browsers: a chip, a clock or a dice throw in the page may
 * make the second one another, and nothing can then be told from either. A picture that only a maker
 * looks at is drawn once, in a browser that may still have the page open (`drawKept`).
 *
 * A page that does not draw ends in one sentence for a person (`PageStopped`): what happened, at
 * which second, and what to do. No wait is without a limit.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DETERMINISM_TOLERANCE } from "../../checks/determinism.ts";
import type { Exec } from "../../media/exec.ts";
import { imageDiff } from "../../media/measure.ts";
import { AT_START, BrowserGone, discard, inBrowser, PageStopped, secondOf } from "./browser.ts";
import { chromeFor } from "./chrome.ts";
import type { PageElement } from "./elements.ts";
import type { Kept } from "./keep.ts";
import { drawing, runUp } from "./run-up.ts";

export { PageStopped };

export interface PageDrawing {
  /** The page's own copy of the project: the browser can read all of it and nothing else. */
  root: string;
  /** The page in it, already unpainted. */
  page: string;
  /** The version of new pages the film pins. */
  version: string;
  w: number;
  h: number;
  /** The rate of the film, at which a page that remembers runs before a second. */
  fps: number;
  seconds: readonly number[];
  /** What was unpainted: a page that draws its letters on a canvas is told to leave them out. */
  unpaint: "text" | "shapes" | "pictures" | "none";
  /** A folder to work in; nothing is left there. */
  scratch: string;
  limits?: { noPictureMs?: number } | undefined;
  /** Resolves once the browser may start, where `exec` has it wait for its turn. */
  turn?: Promise<void> | undefined;
}

export interface DrawnPage {
  png: Buffer;
  elements: PageElement[];
}

/** The pictures of `seconds`, in their order; or why one cannot be trusted. */
export async function drawPage(
  drawing: PageDrawing,
  exec: Exec,
): Promise<(DrawnPage | { why: string })[]> {
  const chrome = chromeFor(drawing.version);
  if (typeof chrome !== "string") throw new PageStopped(chrome.why);
  // A page may build on what it drew before, so time only goes forward.
  const seconds = [...new Set(drawing.seconds)].sort((a, b) => a - b);
  mkdirSync(drawing.scratch, { recursive: true });
  const work = mkdtempSync(join(drawing.scratch, "browser-"));
  try {
    const draw = () => drawnOnce({ ...drawing, seconds }, chrome, work, exec);
    const first = await draw();
    const second = await draw();
    const out = new Map<number, DrawnPage | { why: string }>();
    for (const [i, at] of seconds.entries()) {
      const [a, b] = [first[i], second[i]] as [DrawnPage, DrawnPage];
      const same = await alike(a.png, b.png, work, exec);
      out.set(at, same ? a : { why: "it came out different when drawn a second time" });
    }
    return drawing.seconds.map((at) => out.get(at) as DrawnPage);
  } finally {
    discard(work);
  }
}

/**
 * The pictures of `seconds`, in their order, each drawn once by a browser that is kept: the page is
 * opened only where it is not.
 */
export async function drawKept(
  { page, fps, seconds }: Pick<PageDrawing, "page" | "fps" | "seconds">,
  kept: Kept,
): Promise<Buffer[]> {
  const forward = [...new Set(seconds)].sort((a, b) => a - b);
  const drawn = await pictures({ page, fps, seconds: forward, unpaint: "none" }, kept);
  return seconds.map((second) => (drawn[forward.indexOf(second)] as DrawnPage).png);
}

/**
 * Whether the page, once it drew another second, still draws `second` as in `png`. One that does
 * not shows what it drew before, or chance, or the time of day: a kept one would tell nothing. The
 * other second is drawn as it comes, also by a page that has to run before one that counts.
 */
export async function drawsAgain(
  {
    page,
    fps,
    second,
    png,
    scratch,
  }: Pick<PageDrawing, "page" | "fps" | "scratch"> & {
    second: number;
    png: Buffer;
  },
  kept: Kept,
  exec: Exec,
): Promise<boolean> {
  // Near it: what is there is loaded by now, and a page has at least half a second.
  const other = second >= 1 ? second - 1 : second > 0 ? 0 : 0.5;
  const { browser } = kept;
  browser.at = `at ${secondOf(other)}`;
  await browser.within(browser.draw(other, true), browser.still("window.draw"));
  const [again] = await pictures({ page, fps, seconds: [second], unpaint: "none" }, kept);
  return again !== undefined && alike(png, again.png, scratch, exec);
}

/** Whether two pictures are one, but for what the chip may round otherwise at an edge. */
async function alike(a: Buffer, b: Buffer, work: string, exec: Exec): Promise<boolean> {
  if (a.equals(b)) return true;
  const files = [join(work, "a.png"), join(work, "b.png")] as const;
  writeFileSync(files[0], a);
  writeFileSync(files[1], b);
  const { maxDelta, ssim } = await imageDiff(...files, exec);
  return maxDelta <= DETERMINISM_TOLERANCE.maxDelta && ssim >= DETERMINISM_TOLERANCE.ssim;
}

/** All the pictures from one browser; from a second when the first closed by itself. */
async function drawnOnce(
  drawing: PageDrawing,
  chrome: string,
  work: string,
  exec: Exec,
): Promise<DrawnPage[]> {
  const opening = { ...drawing, chrome, work };
  return twice(() =>
    inBrowser(opening, exec, (browser) => pictures(drawing, { browser, open: false })),
  );
}

/** Draws, and once more in a new browser when that closed by itself. */
export async function twice<T>(drawn: () => Promise<T>): Promise<T> {
  try {
    return await drawn();
  } catch (e) {
    if (!(e instanceof BrowserGone)) throw e;
  }
  try {
    return await drawn();
  } catch (e) {
    if (!(e instanceof BrowserGone)) throw e;
    throw new PageStopped(
      `${e.message}, twice: try again, and if it stays so, make the page lighter or close other programs`,
    );
  }
}

async function pictures(
  { page, fps, seconds, unpaint }: Pick<PageDrawing, "page" | "fps" | "seconds" | "unpaint">,
  on: Pick<Kept, "browser" | "open" | "runs">,
): Promise<DrawnPage[]> {
  const { browser } = on;
  browser.at = AT_START;
  const drawn = await drawing(browser, fps);
  if (!on.open) await browser.open(page);
  on.open = true;
  const back = await runUp(browser, fps);
  on.runs = back > 0;
  /** The first picture the page has not drawn yet. */
  let next = 0;
  const out: DrawnPage[] = [];
  for (const second of seconds) {
    const at = Math.round(second * fps);
    const from = Math.max(next, at - back);
    if (from < at) {
      await drawn(from, at, () => browser.ask(`__fvPage.before(${from}, ${at}, ${fps})`));
    }
    next = at + 1;
    browser.at = `at ${secondOf(second)}`;
    const picture = async (): Promise<DrawnPage> => {
      await browser.draw(second, unpaint !== "text");
      const elements: PageElement[] = await browser.ask(`__fvPage.list(${second})`);
      return { png: await browser.screenshot(), elements };
    };
    out.push(await browser.within(picture(), browser.still("window.draw")));
  }
  return out;
}
