/**
 * The recordings a film plays (plan § 3.3): which film frames show each event of a take, the marks
 * `<source id>:<event>` a beat names, what a beat draws frame by frame (`take.json`) and where its
 * key sounds fall. All four read one placing, so picture, cues and sound cannot drift.
 */
import {
  type Beat,
  type BeatFilm,
  beatPlays,
  filmSources,
  frameAtOrAfter,
  placedAt,
  type Segment,
  shortName,
  shownAt,
  sourceFrame,
  type TakeSound,
} from "@framevise/spec";
import { RefusalError } from "../process/refusal.ts";
import { type MarkSource, toFrame } from "./build.ts";
import type { EventKind, Take, TakeEvent, TakeFrame } from "./take.ts";

export type Takes = Readonly<Record<string, Take>>;

/** The most frames `take.json` may hold for one beat: 16 minutes at 60 fps. */
export const TAKE_JSON_FRAMES_MAX = 60_000;
/** The most key sounds a film may place. */
export const TAKE_SOUNDS_MAX = 5_000;

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** Where a beat is on the film: its start in seconds and its frames `[from, to)`. */
interface Span {
  id: string;
  start: number;
  from: number;
  to: number;
}

/** The beats' spans by the unrounded sums, as `beatSpans` (media/assemble.ts) cuts them. */
function spans(film: BeatFilm): Span[] {
  let start = 0;
  return film.beats.map(({ id, dur }) => {
    const at = start;
    start += dur;
    return { id, start: at, from: toFrame(at, film.fps), to: toFrame(start, film.fps) };
  });
}

/** A recording as one beat plays it. */
interface Playing {
  source: string;
  take: Take;
  segments: readonly Segment[];
}

function playing(beat: BeatFilm["beats"][number], takes: Takes): Playing[] {
  return beatPlays(beat).flatMap(({ source, segments }) => {
    const take = Object.hasOwn(takes, source) ? takes[source] : undefined;
    return take ? [{ source, take, segments }] : [];
  });
}

/**
 * The first film frame of the beat on which segment `index` shows `event`: undefined when the
 * segment does not hold it, or the next segment or the beat's end comes first.
 */
function shows(
  fps: number,
  span: Span,
  { take, segments }: Playing,
  index: number,
  event: TakeEvent,
): number | undefined {
  if (event.frame >= take.frames.length) return undefined;
  const placed = placedAt(segments[index] as Segment, event.frame / take.fps);
  if (placed === undefined) return undefined;
  const n = frameAtOrAfter(span.start + placed, fps);
  if (n >= span.to || shownAt(segments, n / fps - span.start)?.index !== index) return undefined;
  return n;
}

/** The place in `events`, which are in frame order, of the first at or after `frame`. */
function firstFrom(events: readonly TakeEvent[], frame: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((events[mid] as TakeEvent).frame < frame) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Every showing of every event of `kinds` in one play, segment by segment. */
function* showings(
  fps: number,
  span: Span,
  play: Playing,
  kinds: ReadonlySet<EventKind>,
): Generator<{ event: TakeEvent; frame: number }> {
  const { take, segments } = play;
  for (const [index, segment] of segments.entries()) {
    for (let i = firstFrom(take.events, sourceFrame(segment.from, take.fps)); ; i++) {
      const event = take.events[i];
      if (!event || event.frame / take.fps >= segment.to) break;
      if (!kinds.has(event.kind)) continue;
      const frame = shows(fps, span, play, index, event);
      if (frame !== undefined) yield { event, frame };
    }
  }
}

const EVENT_MARK = /^([a-z0-9]+(?:-[a-z0-9]+)*):(.+)$/;

/**
 * The recordings as a mark source. An event's mark is placed by the beat that names it: the first
 * film frame of that beat that shows the event. One shown twice there, or by no segment, has no
 * place.
 */
export function recordingMarks(film: BeatFilm, takes: Takes): MarkSource {
  const recordings = new Set(
    filmSources(film).flatMap((s) => (s.kind === "recording" ? [s.id] : [])),
  );
  const beats = new Map(spans(film).map((span, i) => [span.id, { span, ref: film.beats[i] }]));
  const events = new Map<string, Map<string, TakeEvent>>();
  return {
    marks: new Map(),
    missing: () => undefined,
    within(beat, mark) {
      const [, source, id] = EVENT_MARK.exec(mark) ?? [];
      if (source === undefined || id === undefined || !recordings.has(source)) return undefined;
      const named = `source "${shortName(source)}"`;
      const take = Object.hasOwn(takes, source) ? takes[source] : undefined;
      if (!take) {
        const why = `${named} has no recorded take: record it, then name it in film.json`;
        return { rule: "unplaced-event", why };
      }
      let byId = events.get(source);
      if (!byId) {
        byId = new Map(take.events.map((e) => [e.id, e]));
        events.set(source, byId);
      }
      const event = byId.get(id);
      if (!event) {
        const why = `the take of ${named} has no event "${shortName(id)}": name one of its events.json`;
        return { rule: "unknown-mark", why };
      }
      const own = beats.get(beat);
      const play = own?.ref && playing(own.ref, takes).find((p) => p.source === source);
      const frames = play
        ? play.segments.flatMap((_, i) => shows(film.fps, own.span, play, i, event) ?? [])
        : [];
      const where = `beat "${shortName(beat)}"`;
      const [frame] = frames;
      if (frame === undefined) {
        const why =
          `no segment of ${named} shows it in ${where}: widen one in the beat's "plays", ` +
          "or name another event";
        return { rule: "unplaced-event", why };
      }
      if (frames.length > 1) {
        const why =
          `${named} shows it ${frames.length} times in ${where}: leave one segment that holds it, ` +
          "or play the replay in another beat";
        return { rule: "unplaced-event", why };
      }
      return { t: frame / film.fps };
    },
  };
}

/** What a composition draws of one recording on one film frame. */
export interface DrawnFrame extends TakeFrame {
  /** The frame of `frames.noindex/` shown. */
  plate: number;
  /** The keys first shown on this film frame. */
  keys: string[];
}

/** A beat's `take.json`: each recording it plays, one entry per film frame of the beat. */
export interface BeatTake {
  fps: number;
  sources: Record<string, { scale: number; frames: DrawnFrame[] }>;
}

const KEYS: ReadonlySet<EventKind> = new Set(["key"]);

/**
 * What each beat that plays a recording draws, by its id. Before a source's first segment the
 * first instant of it holds; after a segment, its last frame holds.
 */
export function beatTakes(film: BeatFilm, takes: Takes): Map<string, BeatTake> {
  const out = new Map<string, BeatTake>();
  for (const [i, span] of spans(film).entries()) {
    const plays = playing(film.beats[i] as BeatFilm["beats"][number], takes);
    if (plays.length === 0) continue;
    if (span.to - span.from > TAKE_JSON_FRAMES_MAX) {
      throw refuse(
        `beat "${shortName(span.id)}" plays a recording for more than ${TAKE_JSON_FRAMES_MAX} ` +
          "frames: shorten it or cut it into several beats",
      );
    }
    const sources: BeatTake["sources"] = {};
    for (const play of plays) {
      const { take, segments } = play;
      const last = take.frames.length - 1;
      const keys = new Map<number, string[]>();
      for (const { event, frame } of showings(film.fps, span, play, KEYS)) {
        const own = keys.get(frame) ?? [];
        if (event.key !== undefined) own.push(event.key);
        keys.set(frame, own);
      }
      const frames: DrawnFrame[] = [];
      for (let n = span.from; n < span.to; n++) {
        const at = shownAt(segments, n / film.fps - span.start);
        if (!at) break;
        const shown =
          at.held === "end" ? frameAtOrAfter(at.t, take.fps) - 1 : sourceFrame(at.t, take.fps);
        const plate = Math.max(0, Math.min(last, shown));
        frames.push({ plate, ...(take.frames[plate] as TakeFrame), keys: keys.get(n) ?? [] });
      }
      sources[play.source] = { scale: take.scale, frames };
    }
    out.set(span.id, { fps: film.fps, sources });
  }
  return out;
}

/** One key sound where the mix plays it. */
export interface TakeSoundCue extends TakeSound {
  beat: string;
  /** The event it sounds for, `<source id>:<event>`. */
  mark: string;
  /** Film seconds of the first film frame that shows the event; the sound lands one frame later. */
  cue: number;
}

const SOUNDED = ["key", "click", "save", "request"] as const;

/** Every key sound of the film, in film order: one for each showing of an event that has one. */
export function takeSoundCues(
  film: BeatFilm,
  beats: Readonly<Record<string, Beat>>,
  takes: Takes,
): TakeSoundCue[] {
  const out: TakeSoundCue[] = [];
  for (const [i, span] of spans(film).entries()) {
    const sounds = Object.hasOwn(beats, span.id) ? beats[span.id]?.takeSounds : undefined;
    if (!sounds) continue;
    const kinds = new Set<EventKind>(SOUNDED.filter((k) => sounds[k]));
    for (const play of playing(film.beats[i] as BeatFilm["beats"][number], takes)) {
      for (const { event, frame } of showings(film.fps, span, play, kinds)) {
        if (out.length >= TAKE_SOUNDS_MAX) {
          throw refuse(
            `beat "${shortName(span.id)}" source "${shortName(play.source)}": more than ` +
              `${TAKE_SOUNDS_MAX} key sounds: take some kinds out of takeSounds`,
          );
        }
        const sound = sounds[event.kind as (typeof SOUNDED)[number]] as TakeSound;
        const mark = `${play.source}:${event.id}`;
        out.push({ ...sound, beat: span.id, mark, cue: frame / film.fps });
      }
    }
  }
  return out.sort((a, b) => a.cue - b.cue);
}
