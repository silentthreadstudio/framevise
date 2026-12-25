/**
 * The early test of a look, `look/test/`: a cut of the approved film with the look painted on it.
 * Where its frames are (`testCut`), how long the whole film would take to draw (`drawTime`) and
 * whether the test stands for the film as it is now (`lookTestNow`). Nothing here writes, and the
 * state is told by the journal and the bytes on disk alone.
 */
import { createHash } from "node:crypto";
import { type BigIntStats, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  type BeatFilm,
  Drew,
  type EarlyTest,
  type FormatId,
  type Job,
  LOOK_TEST_LINE_MAX,
  LookTestPlan,
  type Miss,
  VISIBLE,
} from "@framevise/spec";
import { RECORD_MAX_BYTES } from "../client/registry.ts";
import { toFrame } from "../cues/index.ts";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { RefusalError } from "../process/index.ts";
import { codeOf, inside } from "./confine.ts";
import { madeRecord, recordOf } from "./made.ts";
import {
  beatRoots,
  contentHash,
  type Digests,
  drawnFiles,
  engineWritten,
  fileDigest,
  identity,
  Moved,
  PASSES,
  parts,
  pictureInputs,
  type Written,
} from "./picture.ts";
import { readFilm, readFilmFile } from "./read.ts";

const FOLDER = "look/test";
export const LOOK_TEST = {
  plan: `${FOLDER}/plan.json`,
  video: `${FOLDER}/test.mp4`,
  strip: `${FOLDER}/strip.png`,
} as const;

/** The shortest and longest a test may be, seconds. */
const SECONDS = [2, 5] as const;
/** The script, whose `Riskiest:` line stands beside the test. */
const SCRIPT = "script.md";

const RENDER = "run framevise render look/test";

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const sha = (data: string) => createHash("sha256").update(data).digest("hex");
const rounded = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/**
 * The frames of one scene in the test, numbered from the scene's first, `to` not among them. They
 * are frames as the finished film shows them: where a scene's share of the film is one over its own
 * length, `to` is one past its last frame, which the film holds (`assembleFormat`).
 */
export interface Segment {
  beat: string;
  from: number;
  to: number;
}

/** The test's frames, scene by scene; refuses a cut the film does not have or of a wrong length. */
export function testCut(film: BeatFilm, plan: Pick<LookTestPlan, "from" | "to">): Segment[] {
  const { fps, beats } = film;
  const spans = beatSpans(beats, fps);
  const end = (name: "from" | "to") => {
    const { beat, t } = plan[name];
    const at = beats.findIndex((b) => b.id === beat);
    const ref = beats[at];
    const span = spans[at];
    if (!ref || !span) {
      const ids = beats.map((b) => b.id).join(", ");
      throw refuse(`the film has no scene "${beat}", only ${ids}: change ${name}.beat`);
    }
    const own = toFrame(ref.dur, fps);
    if (toFrame(t, fps) > own) {
      throw refuse(`scene "${beat}" is ${ref.dur} s long, so it has no ${t} s: change ${name}.t`);
    }
    // A scene's own end is where the film cuts, which may be a frame before or after it.
    const local = toFrame(t, fps) >= own ? span.count : Math.min(toFrame(t, fps), span.count);
    return { at, local, frame: span.from + local };
  };
  const first = end("from");
  const last = end("to");
  const frames = last.frame - first.frame;
  if (frames < 0) {
    const said = ({ beat, t }: LookTestPlan["from"]) => `scene "${beat}" at ${t} s`;
    throw refuse(
      `the test ends before it starts: to (${said(plan.to)}) comes before from ` +
        `(${said(plan.from)}): change from or to`,
    );
  }
  const [least, most] = SECONDS;
  // A film shorter than the least is tested whole.
  const length = spans.reduce((n, s) => n + s.count, 0);
  if (frames < Math.min(toFrame(least, fps), length) || frames > toFrame(most, fps)) {
    const must =
      length < toFrame(least, fps)
        ? `the whole film, ${rounded(length / fps, 2)} s`
        : `${least} to ${most} s`;
    throw refuse(
      `the test is ${rounded(frames / fps, 2)} s long, and it must be ${must}: change from or to`,
    );
  }
  return beats.slice(first.at, last.at + 1).flatMap((ref, i) => {
    const at = first.at + i;
    const from = at === first.at ? first.local : 0;
    const to = at === last.at ? last.local : (spans[at]?.count ?? 0);
    return to > from ? [{ beat: ref.id, from, to }] : [];
  });
}

/** A job row that may say what its render drew. */
export type DrewRow = Pick<Job, "status"> & { drew?: Drew };

/** A scene of the test, and the hash of the picture its frames are drawn from. */
export interface ScenePicture {
  beat: string;
  picture: string;
}

/** A job this short is mostly its start, so it says little of the fastest drawing. */
const FASTEST_FRAMES = 30;
/** For a Mac that is busy when the whole film is drawn. */
const BUSY = 1.5;

/**
 * The seconds it takes to draw every scene of `film` in every format: at the low end at the fastest
 * drawing its rows hold, at the high end with everything as heavy as the test, whose rows are those
 * of `test`'s pictures in `format`. A format counts by its pixels. Undefined without both figures.
 */
export function drawTime(
  film: BeatFilm,
  format: FormatId,
  rows: readonly DrewRow[],
  test: readonly ScenePicture[],
): { low: number; high: number } | undefined {
  const pixels = (id: FormatId) => {
    const size = film.formats[id];
    return size ? size.w * size.h : undefined;
  };
  const base = pixels(format);
  if (base === undefined) return undefined;
  const scenes = film.beats.reduce((n, b) => n + toFrame(b.dur, film.fps), 0);
  const frames = (Object.keys(film.formats) as FormatId[]).reduce(
    (n, id) => n + (scenes * (pixels(id) ?? 0)) / base,
    0,
  );
  // A row that does not name its format says nothing of a frame's size, so it is left out.
  const drawn = rows.flatMap((row) => {
    const drew = row.status === "done" ? Drew.safeParse(row.drew).data : undefined;
    return drew?.of && drew.frames > 0 && drew.ms > 0 ? [{ ...drew, of: drew.of }] : [];
  });
  // Seconds a frame of `format`'s size.
  const each = drawn.flatMap((d) => {
    const size = pixels(d.of.format);
    const perFrame = d.ms / 1000 / d.frames;
    return size && d.frames >= FASTEST_FRAMES ? [perFrame / (size / base)] : [];
  });
  const own = drawn.filter(
    ({ of }) =>
      of.format === format && test.some((t) => t.beat === of.beat && t.picture === of.picture),
  );
  if (each.length === 0 || own.length === 0) return undefined;
  const ms = own.reduce((n, d) => n + d.ms, 0);
  const count = own.reduce((n, d) => n + d.frames, 0);
  const low = frames * each.reduce((a, b) => Math.min(a, b));
  return { low, high: Math.max(low, ((frames * ms) / 1000 / count) * BUSY) };
}

/** The estimate as the owner reads it, in whole minutes. */
export function timeSentence(time: { low: number; high: number } | undefined): string {
  if (!time) return "framevise could not work out how long the film takes to draw.";
  const low = Math.max(1, Math.round(time.low / 60));
  const high = Math.max(low, Math.ceil(rounded(time.high / 60, 6)));
  const minutes = low === high ? `${low}` : `${low} to ${high}`;
  // The top is no forecast: read as one, it would throw away a look the film can afford.
  const top = low === high ? "" : `: ${high} only if every scene is as heavy as this one`;
  return (
    `Drawing the whole film takes about ${minutes} minute${high === 1 ? "" : "s"} on this Mac` +
    `${top}. Longer if another scene is heavier than this one.`
  );
}

/** What puts a file right with nothing lost. */
const COPY = "replace it with a copy";

/** Why a file of the film cannot be judged. */
class Unjudged extends RefusalError {
  constructor(path: string, what: string, fix = COPY) {
    super({ error: "validation", message: `${path} cannot be judged: it ${what}; ${fix}` });
  }
}

/**
 * What lies at `path` of the film's real folder `root`, looked at name by name: nothing, or an
 * ordinary file (or folder) reached through no link. Anything else is `Unjudged`.
 */
function lies(root: string, path: string, folder = false): BigIntStats | undefined {
  const names = path.split("/");
  let stat: BigIntStats | undefined;
  for (const i of names.keys()) {
    const at = names.slice(0, i + 1).join("/");
    // Only what a render makes again may be removed.
    const made = at === LOOK_TEST.video || at === LOOK_TEST.strip;
    const fault = (what: string) =>
      new Unjudged(at, what, made ? `remove it, then ${RENDER}` : COPY);
    try {
      stat = lstatSync(join(root, at), { bigint: true });
    } catch (e) {
      if (codeOf(e) === "ENOENT") return undefined;
      throw fault(`cannot be read (${String(codeOf(e))})`);
    }
    if (stat.isSymbolicLink()) throw fault("is a link");
    if (i < names.length - 1 || folder) {
      if (!stat.isDirectory()) throw fault("is a file where a folder belongs");
    } else if (!stat.isFile()) {
      throw fault(stat.isDirectory() ? "is a folder, not a file" : "is not a file");
    } else if (stat.nlink > 1n) {
      throw fault("has other hard links");
    }
  }
  return stat;
}

/** The text of a file `lies` passed, held to the size the engine reads unasked. */
function textOf(root: string, path: string, stat: BigIntStats): string {
  if (stat.size > BigInt(RECORD_MAX_BYTES)) {
    throw new Unjudged(path, "is larger than 1 MiB", "make it smaller");
  }
  return readFilmFile(root, path).toString("utf8");
}

/**
 * Refuses a file a scene is drawn from that leads out of the film or nowhere, or shares its bytes
 * through a hard link: what is drawn could change with nothing here to show it.
 */
async function ordinary(root: string, inputs: ReturnType<typeof pictureInputs>): Promise<void> {
  for (const entry of inputs.entries) {
    if ("link" in entry) {
      const path = String(entry.link[0]);
      const at = join(root, path);
      // A link on the project's own path is listed by its name alone; `sources` has held those.
      if (!lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
      let real: string;
      try {
        real = realpathSync(at);
      } catch {
        throw new Unjudged(path, "is a link that leads nowhere");
      }
      if (real !== root && !inside(root, real)) {
        throw new Unjudged(path, "is a link that leads outside the film");
      }
    }
  }
  // Only what a render may draw: a video framevise saved there or git's own files are not held.
  for (const full of await drawnFiles(inputs)) {
    if (statSync(full).nlink > 1) {
      throw new Unjudged(relative(root, full), "has other hard links");
    }
  }
}

/**
 * What the test is drawn from as the film is now: of each scene in the cut the hash of its picture
 * by content, which its job row names (`drew.of.picture`), and the hash of them all with their
 * frames, which the video's record names (`from.picture`).
 */
export async function testSources(
  journal: Journal,
  film: { slug: string; dir: string },
  spec: BeatFilm,
  format: FormatId,
  cut: readonly Segment[],
  digests: Digests,
): Promise<{ picture: string; scenes: ScenePicture[] }> {
  const root = realpathSync(film.dir);
  const written: Written = engineWritten(
    journal,
    { slug: film.slug, dir: root },
    new Set([LOOK_TEST.video, LOOK_TEST.strip]),
  );
  const all = parts(spec);
  const scenes: ScenePicture[] = [];
  const hash = createHash("sha256").update(`${spec.fps} look-test ${format}\n`);
  for (const { beat, from, to } of cut) {
    const own = all.find((p) => p.id === beat);
    if (!own) throw refuse(`the film has no scene "${beat}"`);
    const part = { ...own, roots: beatRoots(root, own) };
    for (let pass = 1; ; pass++) {
      try {
        const inputs = pictureInputs(root, spec, part, format);
        await ordinary(root, inputs);
        const picture = await contentHash(inputs, written, digests);
        scenes.push({ beat, picture });
        hash.update(`${JSON.stringify([beat, from, to, picture])}\n`);
        break;
      } catch (e) {
        if (!(e instanceof Moved) || pass === PASSES) throw e;
      }
    }
  }
  return { picture: hash.digest("hex"), scenes };
}

export interface LookTestNow {
  /** What the agent must put right; none when the test stands. */
  misses: Miss[];
  /** What the owner is told, when nothing is missing. */
  told?: EarlyTest;
  /**
   * Of everything the answer rests on but the time to draw, to tell whether it has changed: any
   * render moves that estimate, so it is told and not compared.
   */
  hash: string;
}

const missed = (misses: Miss[]): LookTestNow => ({ misses, hash: sha(JSON.stringify(misses)) });

/** The misses of a failure to read the film; anything else is thrown on. */
function unreadable(e: unknown, dir: string): Miss[] {
  if (e instanceof RefusalError) return e.body.misses ?? [{ message: e.message }];
  const { code, path } = e as NodeJS.ErrnoException;
  if (typeof code !== "string" || path === undefined) throw e;
  const name = relative(realpathSync(dir), path);
  return [{ message: `${name} cannot be judged: it cannot be read (${code})` }];
}

/** The test as the film is now: what is missing of it, or what the owner is told. */
export async function lookTestNow(
  journal: Journal,
  film: { slug: string; dir: string },
  digests: Digests,
): Promise<LookTestNow> {
  try {
    return await judge(journal, film, digests);
  } catch (e) {
    return missed(unreadable(e, film.dir));
  }
}

async function judge(
  journal: Journal,
  film: { slug: string; dir: string },
  digests: Digests,
): Promise<LookTestNow> {
  const { dir: root, film: spec } = readFilm(film.dir);
  if (!("beats" in spec)) {
    return missed([{ message: "the film is one composition, so it has no scenes to test" }]);
  }
  const [format] = Object.keys(spec.formats) as [FormatId];
  const found = filesOf(root);
  if ("misses" in found) return missed(found.misses);
  const read = readTestPlan(root, spec);
  if ("misses" in read) return missed(read.misses);
  const { plan, cut } = read;
  const sources = await testSources(journal, film, spec, format, cut, digests);
  const riskiest = riskiestOf(root);

  let video: string | undefined;
  if (found.video) {
    const full = join(root, LOOK_TEST.video);
    video = await fileDigest(full, identity(found.video));
  }
  const wrong = videoMiss(journal, film.slug, video, sources.picture, plan.failed !== undefined);
  if (wrong !== undefined) return missed([{ path: LOOK_TEST.video, message: wrong }]);

  const time = drawTime(spec, format, journal.jobs(film.slug), sources.scenes);
  const before = [
    ...opening(plan, cut, spec.fps, video !== undefined),
    ...riskiestSaid(riskiest, spec, cut),
  ];
  const after =
    video === undefined ? [] : ["This is a test. The finished scene has its own approval."];
  const told: EarlyTest = {
    told: [...before, timeSentence(time), ...after],
    ...(video === undefined ? {} : { path: LOOK_TEST.video }),
    ...(plan.failed ? { failed: true } : {}),
  };
  const compared = [before, after, plan.failed !== undefined, sources.picture, video ?? null];
  return { misses: [], told, hash: sha(JSON.stringify(compared)) };
}

/** The video as it lies, or every miss of the test's folder. */
function filesOf(root: string): { video?: BigIntStats } | { misses: Miss[] } {
  const misses: Miss[] = [];
  const look = <T>(path: string, read: () => T): T | undefined => {
    try {
      return read();
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      misses.push({ path, message: e.message });
      return undefined;
    }
  };
  if (!look(FOLDER, () => lies(root, FOLDER, true))) {
    return misses.length > 0 ? { misses } : {};
  }
  const own: string[] = Object.values(LOOK_TEST);
  for (const name of readdirSync(join(root, FOLDER)).sort()) {
    const path = `${FOLDER}/${name}`;
    // `._` files are what macOS writes beside a file on some drives.
    if (own.includes(path) || name === ".DS_Store" || name.startsWith("._")) continue;
    const message =
      `${path} is not one of the test's files: move it out of ${FOLDER}, ` +
      "which holds plan.json, test.mp4 and strip.png only";
    misses.push({ path, message });
  }
  const [, video] = Object.values(LOOK_TEST).map((path) => look(path, () => lies(root, path)));
  if (misses.length > 0) return { misses };
  return video ? { video } : {};
}

/**
 * The plan of the test at `dir` with its cut, read through no link, or what is wrong with it: the
 * one way the plan is read, so that drawing and judging take the same.
 */
export function readTestPlan(
  dir: string,
  film: BeatFilm,
): { plan: LookTestPlan; cut: Segment[] } | { misses: Miss[] } {
  const path = LOOK_TEST.plan;
  try {
    const root = realpathSync(dir);
    const stat = lies(root, path);
    if (!stat) {
      return {
        misses: [{ path, message: `there is no early test: write ${path}, then ${RENDER}` }],
      };
    }
    const read = planOf(textOf(root, path, stat));
    if ("misses" in read) return read;
    try {
      return { plan: read.plan, cut: testCut(film, read.plan) };
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      return { misses: [{ path, message: `${e.message} in ${path}, then ${RENDER}` }] };
    }
  } catch (e) {
    return { misses: unreadable(e, dir) };
  }
}

function planOf(text: string): { plan: LookTestPlan } | { misses: Miss[] } {
  const path = LOOK_TEST.plan;
  const miss = (at: string, why: string) => ({
    path,
    message: `${at}: ${why}; fix it, then ${RENDER}`,
  });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { misses: [miss(path, "is not JSON")] };
  }
  const parsed = LookTestPlan.safeParse(value);
  if (parsed.success) return { plan: parsed.data };
  return {
    misses: parsed.error.issues.map((i) =>
      miss([path, ...i.path.map(String)].join("/"), i.message),
    ),
  };
}

/** Why the video does not stand for the film as it is; none when it does, or none is needed. */
function videoMiss(
  journal: Journal,
  slug: string,
  video: string | undefined,
  picture: string,
  failed: boolean,
): string | undefined {
  // A test the agent says failed needs no video, but the one that is there must be true.
  if (video === undefined) return failed ? undefined : `there is no early test yet: ${RENDER}`;
  const made = recordOf(madeRecord(journal, slug), LOOK_TEST.video, video)?.from?.picture;
  if (made === picture) return undefined;
  const what =
    made === undefined
      ? `framevise did not make ${LOOK_TEST.video}, or it changed since`
      : `${LOOK_TEST.video} is older than its scene or plan`;
  return `${what}: ${RENDER}${failed ? ` again, or delete ${LOOK_TEST.video}` : ""}`;
}

/** `Riskiest:` as a script may write it: in a list, in bold, or both. */
const RISKIEST = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?Riskiest(?:\*\*|__)?:(?:\*\*|__)?(.*)$/;
/** What would break a line, turn it round or drive a terminal. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking control characters out is the point
const UNCLEAN = /[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

/** What the script's `Riskiest:` line says, as one clean line; none when it has none or is empty. */
function riskiestOf(root: string): string | undefined {
  const stat = lies(root, SCRIPT);
  if (!stat) return undefined;
  const lines = textOf(root, SCRIPT, stat).split("\n");
  return lines
    .map((line) => RISKIEST.exec(line.replace(UNCLEAN, " "))?.[1]?.replace(/\s+/g, " ").trim())
    .findLast((said) => said !== undefined && VISIBLE.test(said));
}

const ended = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** The first sentence: what the test is, or that the agent says it failed. */
function opening(plan: LookTestPlan, cut: Segment[], fps: number, played: boolean): string[] {
  if (plan.failed) {
    const why = ended(plan.failed.why);
    const offers = `It offers: ${ended(plan.failed.instead)}`;
    return played
      ? [`Your agent says this test failed: ${why} ${offers}`]
      : [`There is no test to play. Your agent says: ${why} ${offers}`];
  }
  const names = cut.map((s) => s.beat).join(" into ");
  const frames = cut.reduce((n, s) => n + s.to - s.from, 0);
  return [`The early test: ${names}, ${rounded(frames / fps, 1)} s, silent.`];
}

/** The plan's line, and a word when the scenes it names are all outside the test. */
function riskiestSaid(line: string | undefined, film: BeatFilm, cut: Segment[]): string[] {
  if (line === undefined) return ["The plan names no riskiest moment."];
  const whole = [...line];
  const shown =
    whole.length > LOOK_TEST_LINE_MAX
      ? `${whole.slice(0, LOOK_TEST_LINE_MAX - 1).join("")}…`
      : line;
  const told = `Riskiest: ${shown}`;
  // By name only; a scene's name is no part of a longer word.
  const named = film.beats.filter((b) =>
    new RegExp(`(?<![\\w-])${b.id}(?![\\w-])`, "i").test(line),
  );
  const held = named.some((b) => cut.some((s) => s.beat === b.id));
  return named.length > 0 && !held
    ? [told, "The plan names another scene as the riskiest."]
    : [told];
}
