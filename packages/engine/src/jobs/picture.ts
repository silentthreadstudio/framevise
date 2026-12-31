/**
 * The `picture` job: seconds of a page that framevise draws itself, as one PNG. One second is the
 * picture at its full size; several are a strip, side by side in the order they were asked for.
 *
 * It is a maker's look at the work, asked for many times an hour, so each second is drawn once, in a
 * browser that stays open for the next look (`page-engine/keep.ts`). That tells the truth only of a
 * page that draws each second from the second alone, so one of them is asked for again after
 * another (not at the first look at a page that runs up to its seconds). Where it comes out different, all are drawn as every picture a person judges: twice, in
 * two new browsers, and refused where those differ as well.
 *
 * The picture is renamed into its place, so a job that is cancelled or fails leaves nothing.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PageRunners } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { type Exec, localExec, run } from "../media/exec.ts";
import { type FilmBorder, pageBase } from "./page-copy.ts";
import { discard, PageStopped, secondOf } from "./page-engine/browser.ts";
import { drawKept, drawPage, drawsAgain, twice } from "./page-engine/draw.ts";
import { type Keep, openKeep } from "./page-engine/keep.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { RunContext, Runner } from "./runner.ts";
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

/** Without a `keep`, no browser stays open. */
export function pictureRunner(keep: Keep = openKeep({ keepMs: 0 })): Runner {
  return {
    kind: PICTURE_KIND,
    resources: () => declared(PEAKS["page-look"]),
    async run(raw, ctx) {
      const input = raw as PictureInput;
      const { film, page, w, h, path } = input;
      filmPath(film.dir, path);
      const scratch = mkdtempSync(join(pageBase(), "fv-picture-"));
      const temp = filmPath(film.dir, join(dirname(path), `.picture.${randomUUID()}.tmp.png`));
      try {
        const pictures =
          (await lookedAt(input, ctx, keep, scratch)) ?? (await judged(input, ctx, scratch));
        const made =
          pictures.length === 1 ? undefined : await strip(pictures, { w, h }, scratch, ctx.exec);
        mkdirSync(filmPath(film.dir, dirname(path)), { recursive: true });
        ctx.signal.throwIfAborted();
        writeFileSync(temp, made ?? (pictures[0] as Buffer));
        renameSync(temp, filmPath(film.dir, path));
        return { credits: 0, output: { path } };
      } catch (e) {
        throw e instanceof PageStopped ? new PageStopped(`${page}: ${e.message}`) : e;
      } finally {
        rmSync(temp, { force: true });
        discard(scratch);
      }
    },
  };
}

/** Each picture drawn once; nothing for a page of which that tells nothing. */
async function lookedAt(
  { film, page, runners, w, h, fps, seconds }: PictureInput,
  ctx: RunContext,
  keep: Keep,
  scratch: string,
): Promise<Buffer[] | undefined> {
  const on = { film, project: film.dir, page, version: runners.page, w, h, kind: PICTURE_KIND };
  let pictures: Buffer[] | undefined;
  let sure = false;
  const draw = () =>
    keep.use(on, ctx.signal, async (kept) => {
      const fresh = !kept.open;
      pictures = undefined;
      pictures = await drawKept({ page, fps, seconds }, kept);
      const [second, png] = [seconds[0] as number, pictures[0] as Buffer];
      // A page that was only now opened remembers nothing: what is left to see is chance, and that
      // is not worth its running up to the second once more. The next look at it tells.
      sure =
        (fresh && kept.runs === true) ||
        (await drawsAgain({ page, fps, scratch, second, png }, kept, localExec));
      kept.last = !sure;
    });
  await ctx.hold(() =>
    twice(draw).catch((e) => {
      // What went wrong only as it was asked again is no news of the seconds that are wanted.
      if (!pictures || ctx.signal.aborted) throw e;
    }),
  );
  return sure ? pictures : undefined;
}

/** Each picture drawn twice, in two new browsers. */
async function judged(
  { film, page, runners, w, h, fps, seconds }: PictureInput,
  ctx: RunContext,
  scratch: string,
): Promise<Buffer[]> {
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
    new PageStopped([why, copy?.leftOut].filter(Boolean).join("; "));
  const drawn = await drawPage(
    {
      ...{ root: join(scratch, "project"), page, version: runners.page, w, h, fps, seconds },
      ...{ unpaint: "none", scratch, turn },
    },
    exec,
  ).catch((e) => {
    throw e instanceof PageStopped ? stopped(e.message) : e;
  });
  return drawn.map((picture, i) => {
    if (!("why" in picture)) return picture.png;
    throw stopped(
      `at ${secondOf(seconds[i] ?? 0)} the picture came out different when it was drawn a ` +
        "second time: draw each second from the second alone, with no clock and no chance in it",
    );
  });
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
