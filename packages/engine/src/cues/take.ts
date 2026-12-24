/**
 * A recorded take as the engine reads it: the capture worker's `frames.json`, `events.json` and
 * `meta.json` (`workers/capture/README.md`). A take may come from a stranger, so every count and
 * value read from it is bounded, and what the engine does not use is left out.
 */
import { shortName } from "@framevise/spec";

/** The most frames a take may hold (over 16 minutes at 60 fps), and the most events. */
export const TAKE_FRAMES_MAX = 60_000;
export const TAKE_EVENTS_MAX = 20_000;

/** The files of a take's manifest row the engine reads, with the most each may hold, bytes. */
export const TAKE_FILES = {
  "frames.json": 16 * 2 ** 20,
  "events.json": 4 * 2 ** 20,
  "meta.json": 2 ** 20,
} as const;
export type TakeFile = keyof typeof TAKE_FILES;

const KINDS = ["key", "click", "save", "request", "end", "navigate", "open"] as const;
export type EventKind = (typeof KINDS)[number];

export interface TakeFrame {
  mouse: [number, number];
  down: boolean;
  cursor: "arrow" | "text";
  focus: "editor" | "page" | null;
  caret: { x: number; y: number; h: number } | null;
}

export interface TakeEvent {
  id: string;
  kind: EventKind;
  /** The first frame that shows it; the take's length for one no frame shows. */
  frame: number;
  /** A key event's key. */
  key?: string;
}

export interface Take {
  fps: number;
  /** Frame pixels per CSS pixel, the unit of `mouse` and `caret`. */
  scale: number;
  /** Frame `n` of the take is `frames[n]`, and shows from second `n / fps`. */
  frames: TakeFrame[];
  /** In frame order. */
  events: TakeEvent[];
  /** The files it was read from, by their paths in the film. */
  files: string[];
}

type Fields = Record<string, unknown>;
const object = (x: unknown): Fields => (typeof x === "object" && x !== null ? (x as Fields) : {});
const finite = (x: unknown): x is number => Number.isFinite(x);

function frame(raw: unknown, i: number): TakeFrame {
  const { f, mouse, down, cursor, focus, caret } = object(raw);
  const at = caret === null ? null : object(caret);
  const ok =
    f === i &&
    Array.isArray(mouse) &&
    mouse.length === 2 &&
    mouse.every(finite) &&
    typeof down === "boolean" &&
    (cursor === "arrow" || cursor === "text") &&
    (focus === null || focus === "editor" || focus === "page") &&
    (at === null || (finite(at.x) && finite(at.y) && finite(at.h)));
  if (!ok) throw new Error(`frames.json: entry ${i} is not frame ${i} of a take`);
  return {
    mouse: mouse as [number, number],
    down,
    cursor,
    focus,
    caret: at && { x: at.x as number, y: at.y as number, h: at.h as number },
  };
}

function list(raw: unknown, name: TakeFile, max: number): unknown[] {
  if (!Array.isArray(raw)) throw new Error(`${name} must hold an array`);
  if (raw.length > max) throw new Error(`${name} holds more than ${max} entries`);
  return raw;
}

/** Reads a take's three parsed files; throws, naming the file, on what a take does not hold. */
export function parseTake(raw: Record<TakeFile, unknown>): Omit<Take, "files"> {
  const { fps, scale } = object(raw["meta.json"]);
  if (!Number.isInteger(fps) || (fps as number) < 1 || (fps as number) > 60) {
    throw new Error("meta.json: fps must be a whole number from 1 to 60");
  }
  if (!finite(scale) || scale < 1 || scale > 4) {
    throw new Error("meta.json: scale must be a number from 1 to 4");
  }
  const frames = list(raw["frames.json"], "frames.json", TAKE_FRAMES_MAX).map(frame);
  if (frames.length === 0) throw new Error("frames.json holds no frame");
  const seen = new Set<string>();
  const events = list(raw["events.json"], "events.json", TAKE_EVENTS_MAX).map((e, i) => {
    const { id, kind, frame: at, key } = object(e);
    if (typeof id !== "string" || !/^[a-z]+-[1-9]\d{0,5}$/.test(id) || seen.has(id)) {
      throw new Error(`events.json: entry ${i} needs an id of its own, such as "key-1"`);
    }
    seen.add(id);
    if (!KINDS.includes(kind as EventKind)) {
      throw new Error(`events.json: "${shortName(id)}" has a kind a take does not log`);
    }
    if (!Number.isInteger(at) || (at as number) < 0 || (at as number) > frames.length) {
      throw new Error(`events.json: "${id}" needs a frame from 0 to ${frames.length}`);
    }
    return {
      id,
      kind: kind as EventKind,
      frame: at as number,
      ...(kind === "key" && typeof key === "string" ? { key: shortName(key, 40) } : {}),
    };
  });
  events.sort((a, b) => a.frame - b.frame);
  return { fps: fps as number, scale, frames, events };
}

/** How long a take runs, seconds. */
export const takeSeconds = (take: Pick<Take, "frames" | "fps">): number =>
  take.frames.length / take.fps;
