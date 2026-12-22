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

export type Load = "loading" | "ready" | "failed" | "cut";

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
}

/**
 * The owner never decides without what was submitted in front of them. What is broken, cut short or
 * missing holds up approval only: it can always be sent back.
 */
export function readiness(material: Material): Readiness {
  const { online, submission, styleframes, loads, shape, seenOutside } = material;
  if (!online) return { all: "The engine is not running." };
  if (!submission || submission.files.length === 0) {
    return { approve: "There are no submitted files to approve." };
  }
  const shown = [
    ...filesToRead(submission).filter((f) => shownAs(f) !== "none"),
    ...(submission.moments?.flatMap((m) => m.stills) ?? []),
  ].map((f) => loads.get(f.path) ?? "loading");
  const of = (load: Load) => shown.filter((l) => l === load).length;
  if (of("loading")) return { all: `Loading ${count(of("loading"), "submitted file")}.` };
  if (styleframes && submission.moments && shape === "loading") {
    return { all: "Reading film.json." };
  }
  if (!seenOutside && filesToRead(submission).some((f) => shownAs(f) === "none")) {
    return { all: "Some files cannot be shown here. Look at them, then tick the box above." };
  }
  const approve = flaw(submission, styleframes, shape, of("failed"), of("cut"));
  return approve ? { approve } : {};
}

/** What is wrong with a loaded submission, if anything. */
function flaw(
  submission: RoomSubmission,
  styleframes: boolean,
  shape: Material["shape"],
  failed: number,
  cut: number,
): string | undefined {
  if (submission.truncated) {
    return "The list of submitted files is cut short, so some are not shown here.";
  }
  if (failed) return `${count(failed, "submitted file")} failed to load whole.`;
  if (cut) return "A submitted file is too long to show whole.";
  if (!styleframes) return undefined;
  if (!submission.moments) return "The styleframe plan could not be read.";
  if (typeof shape === "string") {
    return "film.json could not be read, so the formats cannot be checked.";
  }
  const formats = formatsOf(submission, shape);
  const missing = submission.moments.reduce((n, m) => n + formats.length - m.stills.length, 0);
  return missing > 0 ? `Stills of the plan that were not submitted: ${missing}.` : undefined;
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
