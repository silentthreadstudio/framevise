/**
 * The pages a film's frames are drawn from, drawn again with one thing left unpainted, so that a
 * check can ask what a line in the picture is.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Film, type Format, type FormatId, runnerOf } from "@framevise/spec";
import { type Exec, localExec } from "../media/exec.ts";
import { frames as decode } from "../media/measure.ts";
import {
  discard,
  type HyperframesOptions,
  type Limits,
  type Scene,
  Stuck,
  snapshotCopy,
} from "./hyperframes.ts";
import { CopyRefused, type FilmBorder, pageBase } from "./page-copy.ts";
import { drawPage, PageStopped } from "./page-engine/draw.ts";
import { unpaintedCopy } from "./unpaint.ts";

/**
 * A frame's page drawn again with one thing left unpainted: its pixels, and what the element list
 * of what drew it says stands on it (boxes as fractions of the frame).
 */
export interface PageCopy {
  rgb: Uint8Array;
  w: number;
  h: number;
  elements: { kind: string; tag: string; label: string | null; box: number[] }[];
  /** What of the project the copy was made without, in sentences that say how to mend it. */
  leftOut?: string;
}

/**
 * What a copy leaves unpainted; `pictures` hides every canvas, picture and video, and `none` draws
 * the page as it is.
 */
export type Unpaint = "text" | "shapes" | "pictures" | "none";

/**
 * Draws the pages of `frames` again, numbered as the judged file numbers them; for each, the copy,
 * or why there is none.
 */
export type PageCopies = (
  unpaint: Unpaint,
  frames: readonly number[],
  exec?: Exec,
) => Promise<(PageCopy | { why: string })[]>;

/** Where a frame of the judged file is drawn: a composition, and the frame's number in it. */
export interface PageFrame {
  /** The film folder, as the command found it: nothing outside it is copied. */
  film: FilmBorder;
  project: string;
  composition: string;
  frame: number;
  /** The scene of the page, named when its drawing stops. */
  scene?: Scene;
}

/** A copy asked for: its place in the answer, its frame of the page and the scene that draws it. */
export type Wanted = [at: number, frame: number, scene: Scene | undefined];

/** What draws the pages: HyperFrames at `version`, or framevise itself, for pages of version `page`. */
export type PagesOf =
  { version: string; fps: number } | { page: string; fps: number; w: number; h: number };

/**
 * `pageCopies` of a film in one format, drawn by what the film pins. A film's pages are of one
 * kind, and what a page holds is never asked: a script can hold the words of both.
 */
export function pageCopiesOf(
  film: Pick<Film, "runners" | "fps" | "formats">,
  format: FormatId,
  at: (frame: number) => PageFrame | { why: string },
  { cli, limits }: Pick<HyperframesOptions, "cli" | "limits"> = {},
): PageCopies {
  const { fps } = film;
  const { kind, version } = runnerOf(film.runners);
  if (kind === "hyperframes") return pageCopies(at, { version, fps }, cli, limits);
  const { w, h } = film.formats[format] as Format;
  return pageCopies(at, { page: version, fps, w, h }, cli, limits);
}

/**
 * Copies of the pages a film's frames are drawn from: taken with the pinned CLI's `snapshot`, which
 * draws as its render does, or for a page of framevise's own with its engine. The project is copied
 * out of the film first, so the film is only read. The frames of one composition share one run of
 * either.
 */
export function pageCopies(
  at: (frame: number) => PageFrame | { why: string },
  input: PagesOf,
  cli: (version: string) => string[] = (version) => ["bunx", `hyperframes@${version}`],
  limits: Limits = {},
): PageCopies {
  return async (unpaint, asked, exec = localExec) => {
    const out: (PageCopy | { why: string })[] = asked.map(() => ({ why: "no page draws it" }));
    const pages = new Map<string, { page: PageFrame; frames: Wanted[] }>();
    for (const [i, frame] of asked.entries()) {
      const page = at(frame);
      if ("why" in page) {
        out[i] = page;
        continue;
      }
      const key = `${page.film.ino}\0${page.project}\0${page.composition}`;
      const known = pages.get(key) ?? { page, frames: [] };
      known.frames.push([i, page.frame, page.scene]);
      pages.set(key, known);
    }
    for (const { page, frames } of pages.values()) {
      // The one place that chooses what draws a page.
      const drawing =
        "page" in input
          ? ownCopy(page, frames, unpaint, input, exec, limits)
          : snapshotCopy(page, frames, unpaint, input, cli, exec, limits);
      const copies = await drawing.catch((e) => {
        const said = e instanceof Error ? e.message : String(e);
        const why = /ENOSPC|no space left/i.test(said)
          ? "the disk is full: free some space and check again"
          : // A refusal, or a drawing that stopped, is said whole: its end says what to do.
            e instanceof PageStopped
            ? sceneOf(frames) + said
            : e instanceof CopyRefused || e instanceof Stuck
              ? said
              : said.split("\n")[0]?.slice(0, 200);
        return frames.map(() => ({ why: `its page could not be drawn again (${why})` }));
      });
      for (const [k, [i]] of frames.entries()) out[i] = copies[k] ?? { why: "no frame was drawn" };
    }
    return out;
  };
}

/**
 * The scene whose seconds a stopped page's sentence counts, before that sentence; nothing for a
 * window, whose page counts the film's.
 */
function sceneOf(frames: readonly Wanted[]): string {
  const [name, other] = new Set(
    frames.flatMap(([, , scene]) => (scene && !scene.ofFilm ? [scene.name] : [])),
  );
  return name !== undefined && other === undefined ? `scene ${name}: ` : "";
}

/** Draws `frames` of a page of framevise's own again, from a copy of the project. */
async function ownCopy(
  page: PageFrame,
  frames: readonly Wanted[],
  unpaint: Unpaint,
  { page: version, fps, w, h }: Extract<PagesOf, { page: string }>,
  exec: Exec,
  limits: Limits,
): Promise<(PageCopy | { why: string })[]> {
  const scratch = mkdtempSync(join(pageBase(), "fv-page-"));
  try {
    const { copy, leftOut } = unpaintedCopy(page, unpaint, scratch);
    const seconds = frames.map(([, frame]) => frame / fps);
    const drawn = await drawPage(
      { root: copy, page: page.composition, version, w, h, fps, seconds, unpaint, scratch, limits },
      exec,
    ).catch((e) => {
      // A file the page asks for and does not get stops it, and may be there as one left out.
      if (!(e instanceof PageStopped) || leftOut === undefined) throw e;
      throw new PageStopped(`${e.message}; ${leftOut}`);
    });
    const out: (PageCopy | { why: string })[] = [];
    for (const one of drawn) {
      if ("why" in one) {
        out.push(one);
        continue;
      }
      const shot = join(scratch, "shot.png");
      writeFileSync(shot, one.png);
      const picture = await decode(shot, [0], exec);
      try {
        const { elements } = one;
        const rgb = picture.read(0).slice();
        const left = leftOut === undefined ? {} : { leftOut };
        out.push({ rgb, w: picture.w, h: picture.h, elements, ...left });
      } finally {
        picture.close();
      }
    }
    return out;
  } finally {
    discard(scratch);
  }
}
