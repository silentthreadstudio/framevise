/** The film's named scenes, as `film.json` times them, and where a video lies in the film. */
import { words } from "../../shared/words.ts";

export interface Scene {
  id: string;
  name: string;
  /** Seconds from the start of the film. */
  from: number;
  dur: number;
}

interface Written {
  beats?: { id?: unknown; title?: unknown; dur?: unknown }[];
  composition?: { windows?: { id?: unknown; title?: unknown; from?: unknown; to?: unknown }[] };
}

const named = (id: string, title: unknown) =>
  typeof title === "string" && title.trim() ? title : words(id);

/** Every scene with its place, or none: one with no length leaves every later start unknown. */
export function scenesOf(text: string): Scene[] {
  const { beats, composition } = JSON.parse(text) as Written;
  const scenes: Scene[] = [];
  for (const { id, title, from, to } of composition?.windows ?? []) {
    if (typeof id !== "string" || typeof from !== "number" || typeof to !== "number") return [];
    if (!(to > from)) return [];
    scenes.push({ id, name: named(id, title), from, dur: to - from });
  }
  if (scenes.length) return scenes;
  let at = 0;
  for (const { id, title, dur } of beats ?? []) {
    if (typeof id !== "string" || typeof dur !== "number" || !(dur > 0)) return [];
    scenes.push({ id, name: named(id, title), from: at, dur });
    at += dur;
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

/** The scene on screen at `seconds` of the video. */
export const sceneAt = (scenes: readonly Scene[], seconds: number) =>
  scenes.findLast((s) => seconds >= s.from - 1e-6);
