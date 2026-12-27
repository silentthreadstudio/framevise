/**
 * The `picture` job: seconds of a page that framevise draws itself, as one PNG. One second is the
 * picture at its full size; several are a strip, side by side in the order they were asked for. All
 * of them come from one browser, and are drawn twice as every picture a person judges.
 *
 * The page's copy is made when the job's turn has come, and the picture is renamed into its place,
 * so a job that is cancelled or fails leaves nothing.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PageRunners } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { type Exec, run } from "../media/exec.ts";
import { type FilmBorder, pageBase } from "./page-copy.ts";
import { discard, PageStopped, secondOf } from "./page-engine/browser.ts";
import { drawPage } from "./page-engine/draw.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";
import { unpaintedCopy } from "./unpaint.ts";

export const PICTURE_KIND = "picture";

export interface PictureInput {
  /** The film folder, as the command found it: the page can read all of it and nothing else. */
  film: FilmBorder;
  /** The page, by its path in the film. */
  page: string;
  runners: PageRunners;
  w: number;
  h: number;
  fps: number;
  /** The seconds of the page's own clock, in the order they are shown. */
  seconds: readonly number[];
  /** Where the PNG goes, by its path in the film. */
  path: string;
}

/** A strip's width, in pixels: what is wider is made smaller again before a model sees it. */
const STRIP_WIDE = 1560;
const GAP = 4;

/** How many pictures of a strip stand in one row. */
export function inRow(count: number, { w, h }: { w: number; h: number }): number {
  return Math.min(count, w > h ? 4 : w < h ? 6 : 5);
}

export function pictureRunner(): Runner {
  return {
    kind: PICTURE_KIND,
    resources: () => declared(PEAKS["page-film"]),
    async run(raw, ctx) {
      const { film, page, runners, w, h, fps, seconds, path } = raw as PictureInput;
      filmPath(film.dir, path);
      const scratch = mkdtempSync(join(pageBase(), "fv-picture-"));
      let copy: ReturnType<typeof unpaintedCopy> | undefined;
      let begin = () => {};
      const turn = new Promise<void>((come) => {
        begin = come;
      });
      const exec: Exec = (argv, spawned) =>
        ctx.exec(argv, {
          ...spawned,
          beforeStart: () => {
            const frame = { film, project: film.dir, composition: page, frame: 0 };
            copy ??= unpaintedCopy(frame, "none", scratch);
            begin();
          },
        });
      const stopped = (why: string) =>
        // A file the page asks for and does not get stops it, and may be there as one left out.
        new PageStopped([`${page}: ${why}`, copy?.leftOut].filter(Boolean).join("; "));
      const temp = filmPath(film.dir, join(dirname(path), `.picture.${randomUUID()}.tmp.png`));
      try {
        const drawn = await drawPage(
          {
            ...{ root: join(scratch, "project"), page, version: runners.page, w, h, fps, seconds },
            ...{ unpaint: "none", scratch, turn },
          },
          exec,
        ).catch((e) => {
          throw e instanceof PageStopped ? stopped(e.message) : e;
        });
        const pictures = drawn.map((picture, i) => {
          if (!("why" in picture)) return picture.png;
          throw stopped(
            `at ${secondOf(seconds[i] ?? 0)} the picture came out different when it was drawn a ` +
              "second time: draw each second from the second alone, with no clock and no chance in it",
          );
        });
        const made =
          pictures.length === 1 ? undefined : await strip(pictures, { w, h }, scratch, ctx.exec);
        mkdirSync(filmPath(film.dir, dirname(path)), { recursive: true });
        ctx.signal.throwIfAborted();
        writeFileSync(temp, made ?? (pictures[0] as Buffer));
        renameSync(temp, filmPath(film.dir, path));
        return { credits: 0, output: { path } };
      } finally {
        rmSync(temp, { force: true });
        discard(scratch);
      }
    },
  };
}

/** The pictures as one PNG: from left to right, then down, each made smaller to fit the row. */
async function strip(
  pictures: readonly Buffer[],
  size: { w: number; h: number },
  scratch: string,
  exec: Exec,
): Promise<Buffer> {
  for (const [i, png] of pictures.entries()) writeFileSync(join(scratch, `strip-${i}.png`), png);
  const across = inRow(pictures.length, size);
  const wide = Math.min(size.w, Math.floor((STRIP_WIDE - GAP * (across - 1)) / across));
  const tile = `tile=${across}x${Math.ceil(pictures.length / across)}:padding=${GAP}:color=0x3070ff`;
  const out = join(scratch, "strip.png");
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-i", join(scratch, "strip-%d.png")],
    ...["-vf", `scale=${wide}:-2:flags=area,format=rgb24,${tile}`, "-frames:v", "1", out],
  ]);
  return readFileSync(out);
}
