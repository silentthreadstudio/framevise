/** The board's rules, apart from the screen: what must load before a decision, and note geometry. */
import { type Box, FormatId, type RoomFile, type RoomSubmission } from "@framevise/spec";
import type { FilmShape } from "./film-json.ts";

export const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A file's name as the room writes it: a character that reorders text is spelled out. */
export const named = (path: string) =>
  path.replace(BIDI, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase()}]`);

export function filmOf(gateId: string): string {
  return gateId.slice(0, gateId.lastIndexOf("."));
}

const TEXT = /\.(md|txt|json|jsonl|csv|ya?ml|toml|css|html?|m?[jt]sx?|srt|vtt|glsl)$/i;

/** How the room shows a file; `none` is one it cannot show. */
export type Shown = "text" | "image" | "video" | "audio" | "none";

export function shownAs({ path, kind }: RoomFile): Shown {
  if (kind === "image" || kind === "video" || kind === "audio") return kind;
  return kind === "document" || TEXT.test(path) ? "text" : "none";
}

const ORDER: Record<Shown, number> = { text: 1, image: 2, video: 3, audio: 4, none: 6 };
/** Written documents lead; data files follow the pictures. */
const rank = (file: RoomFile) =>
  /\.(md|txt)$/i.test(file.path) ? 0 : /\.json$/i.test(file.path) ? 5 : ORDER[shownAs(file)];

/**
 * The files to read before a decision, in reading order. With a styleframe plan there are none: what
 * is approved is the plan's moments in the film's formats, and nothing else under the folder.
 */
export function filesToRead({ files, moments }: RoomSubmission): RoomFile[] {
  return moments ? [] : [...files].sort((a, b) => rank(a) - rank(b));
}

/** Its words head each moment on screen, so the plan is not one of the files set apart. */
const PLAN = "styleframes/plan.json";

/**
 * The files a styleframe plan does not call for: copies and older takes. They are named, never shown
 * in a still's place, and hold up no decision.
 */
export function setAside({ files, moments }: RoomSubmission): RoomFile[] {
  if (!moments) return [];
  const stills = new Set(moments.flatMap((m) => m.stills.map((s) => s.path)));
  return files.filter((f) => !stills.has(f.path) && f.path !== PLAN);
}

/** The columns of the styleframes: the film's formats and any other a still was made in. */
export function formatsOf({ moments = [] }: RoomSubmission, shape?: FilmShape): FormatId[] {
  const made = new Set(moments.flatMap((m) => m.stills.map((s) => s.format)));
  return FormatId.options.filter((f) => made.has(f) || shape?.formats[f]);
}

/**
 * `short` and `unchecked` are `Wholeness`; `failed` did not arrive, `unread` shows but its bytes did
 * not arrive to be checked, `unshown` arrived and did not show, `cut` is too long to show.
 */
export type Load =
  "loading" | "ready" | "failed" | "unread" | "cut" | "short" | "unchecked" | "unshown";

/**
 * A file's load as a decision counts it: one that did not show even after Load again may be looked
 * at another way, like one that cannot be shown here.
 */
function counted(loads: ReadonlyMap<string, Load>, retried: ReadonlySet<string>, path: string) {
  const load = loads.get(path) ?? "loading";
  return load === "unshown" && retried.has(path) ? "unchecked" : load;
}

export const loadingCount = (
  submission: RoomSubmission | undefined,
  loads: ReadonlyMap<string, Load>,
) =>
  submission
    ? onScreen(submission).filter((path) => (loads.get(path) ?? "loading") === "loading").length
    : 0;

export interface Readiness {
  /** Why no decision may be made yet. */
  all?: string;
  /** Why this may be sent back but not approved. */
  approve?: string;
}

export interface Material {
  online: boolean;
  submission: RoomSubmission | undefined;
  styleframes: boolean;
  /** The load of each submitted file the room shows, by its path. */
  loads: ReadonlyMap<string, Load>;
  shape: FilmShape | "loading" | "unreadable";
  /** The owner says they have looked at what the room cannot show. */
  seenOutside: boolean;
  /** The files that had not shown when the owner last pressed Load again, or before. */
  retried?: ReadonlySet<string>;
}

/** Every file that has to be on screen: the files to read and the stills. */
function onScreen(submission: RoomSubmission): string[] {
  return [
    ...filesToRead(submission).filter((f) => shownAs(f) !== "none"),
    ...(submission.moments?.flatMap((m) => m.stills) ?? []),
  ].map((f) => f.path);
}

/** The files still marked as retried: one that shows again starts over, should it fail later. */
export function stillRetried(
  retried: ReadonlySet<string>,
  loads: ReadonlyMap<string, Load>,
): ReadonlySet<string> {
  const shows = new Set<Load | undefined>(["ready", "unchecked", "unread"]);
  return new Set([...retried].filter((path) => !shows.has(loads.get(path))));
}

const unshown = (submission: RoomSubmission) =>
  filesToRead(submission)
    .filter((f) => shownAs(f) === "none")
    .map((f) => f.path);

/**
 * The files the owner has to open another way: those not shown here, those that could not be
 * checked, and those that did not show even after Load again. None until everything has settled, so
 * a tick covers a list that stays.
 */
export function toLookAt(
  submission: RoomSubmission | undefined,
  loads: ReadonlyMap<string, Load>,
  retried: ReadonlySet<string> = new Set(),
): string[] {
  if (!submission) return [];
  const paths = onScreen(submission);
  if (paths.some((path) => (loads.get(path) ?? "loading") === "loading")) return [];
  return [
    ...unshown(submission),
    ...paths.filter((p) => counted(loads, retried, p) === "unchecked"),
  ];
}

/** What a tick holds for: that version of the gate and those files, nothing else. */
export const tickKey = (revision: string, files: readonly string[]) =>
  JSON.stringify([revision, files]);

/**
 * The owner never decides without what was submitted in front of them. What is broken, cut short,
 * missing or unchecked holds up approval only: it can always be sent back.
 */
export function readiness(material: Material): Readiness {
  const {
    online,
    submission,
    styleframes,
    loads,
    shape,
    seenOutside,
    retried = new Set(),
  } = material;
  if (!online) return { all: "The engine is not running." };
  if (!submission || submission.files.length === 0) {
    return { approve: "There are no submitted files to approve." };
  }
  const shown = onScreen(submission).map((path) => counted(loads, retried, path));
  const of = (load: Load) => shown.filter((l) => l === load).length;
  if (of("loading")) return { all: `Loading ${count(of("loading"), "submitted file")}.` };
  if (styleframes && submission.moments && shape === "loading") {
    return { all: "Reading film.json." };
  }
  if (!seenOutside && unshown(submission).length > 0) {
    return {
      all: "Some files cannot be checked or shown here. Look at them, then tick the box above.",
    };
  }
  const unticked = !seenOutside && of("unchecked") > 0;
  const approve = flaw(submission, styleframes, shape, of) ?? (unticked ? TICK_DUE : undefined);
  return approve ? { approve } : {};
}

/** One thing that holds the approval back, and the files it is about. */
export interface Hold {
  say: string;
  files: string[];
}

export const PLAN_UNREAD = "The styleframe plan could not be read.";

/** What holds the approval while the plan does not read; the notice above the files says why. */
export const PLAN_OFF = "Waiting for a plan that can be read.";

/** A step that keeps no plan has no key pictures to approve. */
export const NO_STILLS = "No key pictures are set out to approve.";

export const TICK_DUE = "Look at what cannot be checked or shown here, then tick the box above.";

/**
 * What holds the approval back once all has settled, beyond what the tick lists by name: each such
 * file is named here. A decided gate (`pending` false) has no tick.
 */
export function holding(material: Material & { pending: boolean }): Hold[] {
  const { online, submission, styleframes, loads, shape, pending } = material;
  const { seenOutside, retried = new Set() } = material;
  if (!online || !submission || submission.files.length === 0) return [];
  const paths = onScreen(submission);
  if (paths.some((path) => (loads.get(path) ?? "loading") === "loading")) return [];
  const of = (load: Load) => paths.filter((path) => loads.get(path) === load);
  const tried = (path: string) => pending && retried.has(path);
  const holds: Hold[] = [
    { say: "Not all there, or still being written:", files: of("short") },
    { say: "Did not load:", files: of("failed") },
    { say: "Shows here, but could not be checked in full:", files: of("unread") },
    { say: "Did not show:", files: of("unshown").filter((path) => !tried(path)) },
    { say: "Too long to show whole:", files: of("cut") },
  ].filter((hold) => hold.files.length > 0);
  // Named in the tick; here it is only said that loading again did not help.
  const stuck = of("unshown").filter(tried).length;
  if (stuck && !seenOutside) {
    holds.push({
      say: `${count(stuck, "file")} still did not show after loading again.`,
      files: [],
    });
  }
  // What is wrong with the submission as a whole, which no file's load says.
  const rest = pending && shape !== "loading" && flaw(submission, styleframes, shape, () => 0);
  return rest ? [...holds, { say: rest, files: [] }] : holds;
}

/** What is wrong with a loaded submission, if anything. */
function flaw(
  submission: RoomSubmission,
  styleframes: boolean,
  shape: Material["shape"],
  of: (load: Load) => number,
): string | undefined {
  const some = (n: number, one: string, many: string) =>
    `${count(n, "submitted file")} ${n === 1 ? one : many}.`;
  if (submission.truncated) {
    return "Waiting for the whole list of files.";
  }
  if (of("short")) return some(of("short"), "is not all there", "are not all there");
  if (of("failed")) return some(of("failed"), "did not load", "did not load");
  if (of("unread")) return some(of("unread"), "could not be checked", "could not be checked");
  if (of("unshown")) return some(of("unshown"), "did not show", "did not show");
  if (of("cut")) return "A submitted file is too long to show whole.";
  if (!styleframes) return undefined;
  if (submission.planError) return PLAN_OFF;
  if (!submission.moments) return NO_STILLS;
  if (typeof shape === "string") {
    return "film.json could not be read, so the formats cannot be checked.";
  }
  const formats = formatsOf(submission, shape);
  const missing = submission.moments.reduce((n, m) => n + formats.length - m.stills.length, 0);
  if (missing <= 0) return undefined;
  return `${count(missing, "planned still")} ${missing === 1 ? "was" : "were"} not submitted.`;
}

/** Where a region is, in words: "top left, 30% wide, 20% tall". */
export function regionWords(box: Box, size: Size): string {
  const third = (middle: number, of: number) =>
    Math.max(0, Math.min(2, Math.floor((middle / of) * 3)));
  const row = ["top", "middle", "bottom"][third(box.y + box.h / 2, size.h)];
  const column = ["left", "centre", "right"][third(box.x + box.w / 2, size.w)];
  const place = row === "middle" && column === "centre" ? "centre" : `${row} ${column}`;
  const share = (part: number, of: number) => Math.max(1, Math.round((part / of) * 100));
  return `${place}, ${share(box.w, size.w)}% wide, ${share(box.h, size.h)}% tall`;
}

/** A format's size in source pixels: the film's, or the still's own without film.json. */
export function formatSize(
  submission: RoomSubmission | undefined,
  shape: FilmShape | undefined,
  format: string,
): Size | undefined {
  const still = submission?.moments?.flatMap((m) => m.stills).find((s) => s.format === format);
  return shape?.formats[format] ?? (still && { w: still.width, h: still.height });
}

export interface Size {
  w: number;
  h: number;
}

/** A box dragged on screen, from and to in the shown image's pixels, in the format's source pixels. */
export function toSource(
  from: { x: number; y: number },
  to: { x: number; y: number },
  shown: Size,
  source: Size,
): Box {
  const axis = (a: number, b: number, size: number, full: number) => {
    const scale = full / size;
    const clamp = (n: number) => Math.min(Math.max(Math.round(n * scale), 0), full);
    const low = Math.min(clamp(Math.min(a, b)), full - 1);
    return { low, length: Math.max(clamp(Math.max(a, b)) - low, 1) };
  };
  const x = axis(from.x, to.x, shown.w, source.w);
  const y = axis(from.y, to.y, shown.h, source.h);
  return { x: x.low, y: y.low, w: x.length, h: y.length };
}

/** Why a typed box cannot be pinned on a format of this size, or undefined when it can. */
export function boxProblem({ x, y, w, h }: Box, source: Size): string | undefined {
  if (![x, y, w, h].every(Number.isFinite)) return "Fill all four numbers, or clear them.";
  if (x < 0 || y < 0 || w <= 0 || h <= 0) return "Width and height must be above 0.";
  if (x + w > source.w || y + h > source.h) {
    return `The region must lie inside ${source.w} × ${source.h}.`;
  }
  return undefined;
}

/**
 * A note on a still is sent with its moment's id in front, for the agent. The owner reads the
 * picture's number there instead.
 */
export function noteWords(
  text: string,
  moments: readonly { id: string }[] | undefined,
): { picture?: string; text: string } {
  const lead = /^([a-z0-9]+(?:-[a-z0-9]+)*): /.exec(text);
  if (!lead || !moments?.length) return { text };
  const at = moments.findIndex((moment) => moment.id === lead[1]);
  const rest = text.slice(lead[0].length);
  // A picture dropped since the note was made has no number; its id still says nothing.
  return at < 0 ? { text: rest } : { picture: `Picture ${at + 1}`, text: rest };
}
