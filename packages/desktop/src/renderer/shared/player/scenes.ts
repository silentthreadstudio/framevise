/** The film's named scenes, as `film.json` times them, and where a video lies in the film. */
import { words } from "../words.ts";

export interface Scene {
  id: string;
  name: string;
  /** One or two words for its place on the line, where its whole name has no room. */
  short?: string | undefined;
  /** Seconds from the start of the film. */
  from: number;
  dur: number;
}

interface Written {
  beats?: { id?: unknown; title?: unknown; dur?: unknown }[];
  composition?: { windows?: { id?: unknown; title?: unknown; from?: unknown; to?: unknown }[] };
}

/**
 * A scene from `start` to `end` seconds, moved onto the frames the engine gives it: `beatSpans` and
 * `toFrame` in the engine, which the app may not import. Both ends are rounded, so it starts where
 * the scene before it stops.
 */
function onFrames(start: number, end: number, fps: number) {
  const frame = (seconds: number) => Math.round(Number((seconds * fps).toFixed(6)));
  const first = frame(start);
  return { from: first / fps, dur: (frame(end) - first) / fps };
}

const named = (id: string, title: unknown) =>
  typeof title === "string" && title.trim() ? title : words(id);

/** Every scene with its place, or none: one with no length leaves every later start unknown. */
export function scenesOf(text: string, fps: number): Scene[] {
  const { beats, composition } = JSON.parse(text) as Written;
  const scenes: Scene[] = [];
  for (const { id, title, from, to } of composition?.windows ?? []) {
    if (typeof id !== "string" || typeof from !== "number" || typeof to !== "number") return [];
    if (!(to > from)) return [];
    scenes.push({ id, name: named(id, title), ...onFrames(from, to, fps) });
  }
  if (scenes.length) return scenes;
  let at = 0;
  for (const { id, title, dur } of beats ?? []) {
    if (typeof id !== "string" || typeof dur !== "number" || !(dur > 0)) return [];
    // Summed unrounded, as the engine sums them.
    const start = at;
    at += dur;
    scenes.push({ id, name: named(id, title), ...onFrames(start, at, fps) });
  }
  return scenes;
}

/** What one video shows of the film: where it starts in it, and its scenes in its own time. */
export interface Stretch {
  offset: number;
  scenes: Scene[];
}

/** A beat's render shows that beat alone; every other video shows the film from its start. */
export function stretch(scenes: readonly Scene[], beat: string | undefined): Stretch {
  if (beat === undefined) return { offset: 0, scenes: [...scenes] };
  const own = scenes.find((s) => s.id === beat);
  return own ? { offset: own.from, scenes: [{ ...own, from: 0 }] } : { offset: 0, scenes: [] };
}

/** The first frame that is wholly a scene's. */
export const firstFrame = ({ from }: Scene, rate: number) => Math.ceil(from * rate - 1e-6);

/** The scene before or after a frame. From inside a scene, back goes first to where it began. */
export function sceneBeside(
  scenes: readonly Scene[],
  frame: number,
  rate: number,
  by: -1 | 1,
): Scene | undefined {
  return by > 0
    ? scenes.find((one) => firstFrame(one, rate) > frame)
    : // Half a second in, he means the one before.
      (scenes.findLast((one) => firstFrame(one, rate) < frame - rate / 2) ?? scenes[0]);
}

/** The scene on screen at `seconds` of the video. */
export const sceneAt = (scenes: readonly Scene[], seconds: number) =>
  scenes.findLast((s) => seconds >= s.from - 1e-6);
