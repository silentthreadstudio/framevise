/** The board's rules, apart from the screen: what must load before a decision, and note geometry. */
import {
  type Box,
  FormatId,
  type RoomFile,
  type RoomNoteRequest,
  type RoomSubmission,
} from "@framevise/spec";
import type { FilmShape } from "./film-json.ts";

export const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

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

/**
 * The files a styleframe plan does not call for: copies, older takes, the plan itself. They are
 * named, never shown in a still's place, and hold up no decision.
 */
export function setAside({ files, moments }: RoomSubmission): RoomFile[] {
  if (!moments) return [];
  const stills = new Set(moments.flatMap((m) => m.stills.map((s) => s.path)));
  return files.filter((f) => !stills.has(f.path));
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

/** The owner never decides without what was submitted in front of them. */
export function readiness(material: Material): Readiness {
  const { online, submission, styleframes, loads, shape, seenOutside } = material;
  if (!online) return { all: "The engine is not running." };
  if (!submission || submission.files.length === 0) {
    return { approve: "There are no submitted files to approve." };
  }
  if (submission.truncated) {
    return { all: "The list of submitted files is cut short, so some are not shown here." };
  }
  const shown = [
    ...filesToRead(submission).filter((f) => shownAs(f) !== "none"),
    ...(submission.moments?.flatMap((m) => m.stills) ?? []),
  ].map((f) => loads.get(f.path) ?? "loading");
  const of = (load: Load) => shown.filter((l) => l === load).length;
  if (of("failed")) return { all: `${count(of("failed"), "submitted file")} failed to load.` };
  if (of("cut")) return { all: "A submitted file is too long to show whole." };
  if (of("loading")) return { all: `Loading ${count(of("loading"), "submitted file")}.` };
  if (!seenOutside && filesToRead(submission).some((f) => shownAs(f) === "none")) {
    return { all: "Some files cannot be shown here. Look at them, then tick the box above." };
  }
  if (!styleframes) return {};
  if (!submission.moments) return { approve: "The styleframe plan could not be read." };
  if (shape === "loading") return { all: "Reading film.json." };
  if (shape === "unreadable") {
    return { approve: "film.json could not be read, so the formats cannot be checked." };
  }
  const formats = formatsOf(submission, shape);
  const missing = submission.moments.reduce((n, m) => n + formats.length - m.stills.length, 0);
  return missing > 0 ? { approve: `Stills of the plan that were not submitted: ${missing}.` } : {};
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

/** A note on a still, kept until the decision: the engine has no way to take a note back. */
export interface DraftNote {
  key: string;
  moment: string;
  format: FormatId;
  /** The moment's time in the film, in seconds, when film.json gives it. */
  time?: number;
  region?: Box;
  text: string;
}

export function noteRequest(film: string, draft: DraftNote): RoomNoteRequest {
  const { moment, format, time, region, text } = draft;
  return {
    film,
    text: `${moment}: ${text}`,
    format,
    ...(time === undefined ? {} : { time }),
    ...(region ? { region } : {}),
  };
}

export interface Draft {
  note: string;
  pick?: string;
  notes: DraftNote[];
}

export const EMPTY_DRAFT: Draft = { note: "", notes: [] };
