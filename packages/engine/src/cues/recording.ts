/**
 * The recordings a film plays (plan § 3.3): which take frame each film frame shows, the marks
 * `<source id>:<event>` a beat names, what a beat draws frame by frame (`take.json`) and where its
 * key sounds fall. An event is placed where the drawn frames bring it on screen, so picture, cues
 * and sound cannot drift.
 */
import {
  type Beat,
  type BeatFilm,
  beatPlays,
  filmSources,
  frameAtOrAfter,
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

/** The most frames the `take.json` of all beats may hold together: 16 minutes at 60 fps. */
export const TAKE_JSON_FRAMES_MAX = 60_000;
/** The most key sounds a film may place. */
export const TAKE_SOUNDS_MAX = 5_000;
/** The most events a film's pieces may show together, each counted as often as it is shown. */
export const TAKE_EVENTS_SHOWN_MAX = 200_000;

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

/** The first of `[from, to)` that `holds`, which holds from there on; `to` when none does. */
function firstThat(from: number, to: number, holds: (n: number) => boolean): number {
  let low = from;
  let high = to;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (holds(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** One segment of a play, on the beat's film frames. */
interface Piece {
  /** The film frames `[from, to)` it is the one on screen. */
  from: number;
  to: number;
  /** The take frames `[lo, hi)` it plays. */
  lo: number;
  hi: number;
  /** The take frame it shows on film frame `n`, one of its own: never less than on the one before. */
  plate: (n: number) => number;
}

/** A play's segments as film frames, in the order they come. */
function pieces(fps: number, span: Span, { take, segments }: Playing): Piece[] {
  const local = (n: number) => n / fps - span.start;
  const last = take.frames.length - 1;
  // Stable, so of two placed at one instant the later listed is on screen, as `shownAt` has it.
  const ordered = [...segments].sort((a, b) => a.at - b.at);
  const starts = ordered.map((s) =>
    firstThat(span.from, span.to, (n) => shownAt([s], local(n))?.held !== "start"),
  );
  return ordered.map((s, i) => ({
    from: starts[i] as number,
    to: starts[i + 1] ?? span.to,
    lo: sourceFrame(s.from, take.fps),
    hi: Math.min(frameAtOrAfter(s.to, take.fps), take.frames.length),
    plate: (n) => {
      const at = shownAt([s], local(n)) as NonNullable<ReturnType<typeof shownAt>>;
      // A segment that is over holds its last frame.
      const shown =
        at.held === "end" ? frameAtOrAfter(at.t, take.fps) - 1 : sourceFrame(at.t, take.fps);
      return Math.max(0, Math.min(last, shown));
    },
  }));
}

/**
 * The take frame held before the first piece: the one before its `from`, so nothing that happens
 * at `from` is seen before the piece starts and is heard.
 */
const heldBefore = (list: readonly Piece[]) => Math.max(0, (list[0]?.lo ?? 0) - 1);

/** The place in `events`, which are in frame order, of the first at or after `frame`. */
const firstFrom = (events: readonly TakeEvent[], frame: number): number =>
  firstThat(0, events.length, (i) => (events[i] as TakeEvent).frame >= frame);

type Frames = readonly [lo: number, hi: number];

/** Each event on a take frame in `ranges` and in `(above, upTo]`, once, in frame order. */
function each(
  events: readonly TakeEvent[],
  ranges: readonly Frames[],
  above: number,
  upTo: number,
  found: (event: TakeEvent) => void,
): void {
  let done = above;
  for (const [lo, hi] of [...ranges].sort((a, b) => a[0] - b[0])) {
    for (let i = firstFrom(events, Math.max(lo, done + 1)); ; i++) {
      const event = events[i];
      if (!event || event.frame >= hi || event.frame > upTo) break;
      found(event);
    }
    done = Math.max(done, Math.min(hi - 1, upTo));
  }
}

/**
 * Each time an event of a piece comes on screen, with the film frame it does. A piece brings on
 * what it plays: on its first frame what is there already, then each as the take reaches it. An
 * event that a fast piece plays and no film frame catches comes on where the next one shows it.
 * What a piece carries on from the one before it is not brought on again; after a jump back it is.
 */
function walk(
  list: readonly Piece[],
  events: readonly TakeEvent[],
  shown: (event: TakeEvent, frame: number) => void,
): void {
  let prev = (list[0]?.lo ?? 0) - 1;
  /** Take frames played and not yet on screen. */
  let unseen: Frames[] = [];
  for (const piece of list) {
    const own: Frames = [piece.lo, piece.hi];
    if (piece.from >= piece.to) {
      unseen.push([Math.max(prev + 1, piece.lo), piece.hi]);
      continue;
    }
    const first = piece.plate(piece.from);
    const last = piece.plate(piece.to - 1);
    if (first < prev) unseen = [];
    const above = first < prev ? -1 : prev;
    each(events, [...unseen, own], above, first, (e) => shown(e, piece.from));
    each(events, [own], first, last, (e) =>
      shown(
        e,
        firstThat(piece.from, piece.to, (n) => piece.plate(n) >= e.frame),
      ),
    );
    unseen = [...unseen, own].flatMap(([lo, hi]): Frames[] =>
      Math.max(lo, last + 1) < hi ? [[Math.max(lo, last + 1), hi]] : [],
    );
    prev = last;
  }
}

/** A cap a film is past, as a miss of the beat that passed it, so a submit says it too. */
function tooMuch(beat: number, message: string): RefusalError {
  const misses = [{ message: `film.json/beats/${beat}/plays (take-cap): ${message}` }];
  return new RefusalError({ error: "validation", message, misses });
}

const named = (beat: string, source: string) =>
  `beat "${shortName(beat)}" source "${shortName(source)}"`;

/** Walks plays for a whole film, which may show only so many events. */
function meter() {
  let left = TAKE_EVENTS_SHOWN_MAX;
  return (
    fps: number,
    span: Span,
    beat: number,
    play: Playing,
    shown: (event: TakeEvent, frame: number) => void,
  ) =>
    walk(pieces(fps, span, play), play.take.events, (event, frame) => {
      if (left-- <= 0) {
        throw tooMuch(
          beat,
          `${named(span.id, play.source)}: the film plays more than ${TAKE_EVENTS_SHOWN_MAX} ` +
            "events of its takes, counting each piece: cut pieces, or record shorter takes",
        );
      }
      shown(event, frame);
    });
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
      const frames: number[] = [];
      if (play) walk(pieces(film.fps, own.span, play), [event], (_, n) => frames.push(n));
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
 * What each beat that plays a recording draws, by its id. Before a source's first segment the take
 * frame before its `from` holds; after a segment, its last frame holds.
 */
export function beatTakes(film: BeatFilm, takes: Takes): Map<string, BeatTake> {
  const out = new Map<string, BeatTake>();
  const walked = meter();
  let total = 0;
  for (const [i, span] of spans(film).entries()) {
    const plays = playing(film.beats[i] as BeatFilm["beats"][number], takes);
    const [one] = plays;
    if (!one) continue;
    total += span.to - span.from;
    if (total > TAKE_JSON_FRAMES_MAX) {
      throw tooMuch(
        i,
        `${named(span.id, one.source)}: the beats that play recordings last more than ` +
          `${TAKE_JSON_FRAMES_MAX} frames together: shorten it, or another of them`,
      );
    }
    const sources: BeatTake["sources"] = {};
    for (const play of plays) {
      const { take } = play;
      const keys = new Map<number, string[]>();
      walked(film.fps, span, i, play, (event, frame) => {
        if (!KEYS.has(event.kind) || event.key === undefined) return;
        const own = keys.get(frame);
        if (own) own.push(event.key);
        else keys.set(frame, [event.key]);
      });
      const list = pieces(film.fps, span, play);
      const frames: DrawnFrame[] = [];
      let at = -1;
      for (let n = span.from; n < span.to; n++) {
        while (n >= (list[at + 1]?.from ?? Number.POSITIVE_INFINITY)) at++;
        const plate = list[at]?.plate(n) ?? heldBefore(list);
        frames.push({ plate, ...(take.frames[plate] as TakeFrame), keys: keys.get(n) ?? [] });
      }
      sources[play.source] = { scale: take.scale, frames };
    }
    out.set(span.id, { fps: film.fps, sources });
  }
  return out;
}

const SOUNDED = ["key", "click", "save", "request"] as const;
export type SoundedKind = (typeof SOUNDED)[number];

/** One key sound where the mix plays it. */
export interface TakeSoundCue extends TakeSound {
  beat: string;
  kind: SoundedKind;
  /** The event it sounds for, `<source id>:<event>`. */
  mark: string;
  /** Film seconds of the first film frame that shows the event; the sound lands one frame later. */
  cue: number;
}

/** What a beat leaves of a source: the take frame on its last film frame, and the kinds it sounds. */
interface Left {
  beat: number;
  plate: number;
  kinds: ReadonlySet<string>;
}

/**
 * Every key sound of the film, in film order: one for each showing of an event that has one. A
 * beat that opens on the frame the one before it ended on, or further into the take, does not
 * sound again what that one left on screen and sounded.
 */
export function takeSoundCues(
  film: BeatFilm,
  beats: Readonly<Record<string, Beat>>,
  takes: Takes,
): TakeSoundCue[] {
  const out: TakeSoundCue[] = [];
  const walked = meter();
  const left = new Map<string, Left>();
  for (const [i, span] of spans(film).entries()) {
    const sounds = Object.hasOwn(beats, span.id) ? beats[span.id]?.takeSounds : undefined;
    if (!sounds) continue;
    const kinds = new Set<string>(SOUNDED.filter((k) => sounds[k]));
    if (kinds.size === 0) continue;
    for (const play of playing(film.beats[i] as BeatFilm["beats"][number], takes)) {
      const list = pieces(film.fps, span, play);
      const before = left.get(play.source);
      const [open] = list;
      const carried =
        before?.beat === i - 1 &&
        open?.from === span.from &&
        open.from < open.to &&
        open.plate(open.from) >= before.plate
          ? before
          : undefined;
      const last = list.findLast((p) => p.from < p.to);
      if (last) left.set(play.source, { beat: i, plate: last.plate(last.to - 1), kinds });
      walked(film.fps, span, i, play, (event, frame) => {
        if (!kinds.has(event.kind)) return;
        if (carried && frame === span.from && event.frame <= carried.plate) {
          if (carried.kinds.has(event.kind)) return;
        }
        if (out.length >= TAKE_SOUNDS_MAX) {
          throw tooMuch(
            i,
            `${named(span.id, play.source)}: more than ${TAKE_SOUNDS_MAX} key sounds: ` +
              "take some kinds out of takeSounds",
          );
        }
        const kind = event.kind as SoundedKind;
        const mark = `${play.source}:${event.id}`;
        const sound = sounds[kind] as TakeSound;
        out.push({ ...sound, beat: span.id, kind, mark, cue: frame / film.fps });
      });
    }
  }
  return out.sort((a, b) => a.cue - b.cue);
}
