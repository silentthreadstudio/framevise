/**
 * The pages a film's frames are drawn from, drawn again with one thing left unpainted, so that a
 * check can ask what a line in the picture is.
 */
import { type Exec, localExec } from "../media/exec.ts";
import { type Limits, type Scene, Stuck, snapshotCopy } from "./hyperframes.ts";
import { CopyRefused, type FilmBorder } from "./page-copy.ts";

/**
 * A frame's page drawn again with one thing left unpainted: its pixels, and what the CLI's element
 * list says stands on it (boxes as fractions of the frame).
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

/**
 * Copies of the pages a film's frames are drawn from, taken with the pinned CLI's `snapshot`, which
 * draws as its render does. The project is copied out of the film first, so the film is only read.
 * The frames of one composition share one run of the CLI.
 */
export function pageCopies(
  at: (frame: number) => PageFrame | { why: string },
  input: { version: string; fps: number },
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
      const copies = await snapshotCopy(page, frames, unpaint, input, cli, exec, limits).catch(
        (e) => {
          const said = e instanceof Error ? e.message : String(e);
          const why = /ENOSPC|no space left/i.test(said)
            ? "the disk is full: free some space and check again"
            : // A refusal, or a drawing that stuck, is said whole: its end says what to do.
              e instanceof CopyRefused || e instanceof Stuck
              ? said
              : said.split("\n")[0]?.slice(0, 200);
          return frames.map(() => ({ why: `its page could not be drawn again (${why})` }));
        },
      );
      for (const [k, [i]] of frames.entries()) out[i] = copies[k] ?? { why: "no frame was drawn" };
    }
    return out;
  };
}
