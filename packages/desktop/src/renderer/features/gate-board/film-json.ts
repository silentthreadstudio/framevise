/**
 * The one place the room reads `film.json`: each format's size in source pixels, and where each beat
 * or window starts, so a note on a moment holds its time in the film. No room route gives either.
 */
export interface FilmShape {
  formats: Record<string, { w: number; h: number }>;
  /** Film seconds at which each beat or window starts. */
  starts: Record<string, number>;
}

const positive = (n: unknown): n is number => typeof n === "number" && n > 0;

/** Only what the room needs is read, so a film of an older or newer shape still opens. */
export function readFilmShape(text: string): FilmShape {
  const film = JSON.parse(text) as {
    formats?: Record<string, { w?: unknown; h?: unknown }>;
    beats?: { id?: unknown; dur?: unknown }[];
    composition?: { windows?: { id?: unknown; from?: unknown }[] };
  };
  const formats: FilmShape["formats"] = {};
  for (const [id, size] of Object.entries(film.formats ?? {})) {
    if (positive(size?.w) && positive(size.h)) formats[id] = { w: size.w, h: size.h };
  }
  if (Object.keys(formats).length === 0) throw new Error("film.json declares no format");
  const starts: FilmShape["starts"] = {};
  for (const { id, from } of film.composition?.windows ?? []) {
    if (typeof id === "string" && typeof from === "number") starts[id] = from;
  }
  let at = 0;
  for (const { id, dur } of film.beats ?? []) {
    // A beat with no length leaves every later start unknown.
    if (typeof id !== "string" || !positive(dur)) break;
    starts[id] = at;
    at += dur;
  }
  return { formats, starts };
}
