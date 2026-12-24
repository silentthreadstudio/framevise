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

/** A recording as the film has played it so far, carried from each beat that plays it to the next. */
interface Seen {
  /** The take frame on the last film frame that showed the source. */
  on: number;
  /** The one the last piece with a film frame ended on: nothing up to it is brought on again. */
  plate: number;
  /** Take frames played and not yet on screen. */
  unseen: Frames[];
}

const notYet = (): Seen => ({ on: -1, plate: -1, unseen: [] });

/**
 * A beat's pieces, led by what holds until the first of them starts. A beat **goes on** where the
 * recording was last left no earlier than the frame before its first piece's `from` and no later
 * than the first frame that piece draws: that frame holds, and nothing on it is brought on again.
 * Otherwise it is a **new telling**: the frame before `from` holds, so nothing that happens at
 * `from` is seen before the piece starts and is heard, and where that takes the picture back, what
 * the beat plays is brought on anew. At `from` 0 there is no frame before: the take's first holds,
 * and what is on it is brought on with the wait.
 */
function held(span: Span, list: readonly Piece[], seen: Seen): Piece[] {
  const [first] = list;
  // With no wait, the walk sees from the first piece's own frame whether the picture goes back.
  if (!first || first.from <= span.from) return [...list];
  // A piece too short to have a film frame comes on with the next: the earlier of the two holds.
  const shown = list.find((p) => p.from < p.to);
  const lead = shown ? list.slice(0, list.indexOf(shown) + 1) : list;
  const lo = Math.min(...lead.map((p) => p.lo));
  const drawn = shown ? shown.plate(shown.from) : lo;
  const goesOn = seen.on >= 0 && seen.on >= lo - 1 && seen.on <= drawn;
  const at = goesOn ? seen.on : Math.max(0, lo - 1);
  // The wait takes the picture back: what was shown from `lo` on is to be shown again.
  if (at < seen.on) seen.plate = Math.min(lo, ...seen.unseen.map(([from]) => from)) - 1;
  const hi = lo === 0 && !goesOn ? 1 : at;
  return [{ from: span.from, to: first.from, lo: at, hi, plate: () => at }, ...list];
}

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

/** `ranges` above `last`, those that meet made one. */
function above(last: number, ranges: readonly Frames[]): Frames[] {
  const out: [number, number][] = [];
  for (const [lo, hi] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const from = Math.max(lo, last + 1);
    if (from >= hi) continue;
    const open = out.at(-1);
    if (open && from <= open[1]) open[1] = Math.max(open[1], hi);
    else out.push([from, hi]);
  }
  return out;
}

/**
 * Each time an event of a piece comes on screen, with the film frame it does. A piece brings on
 * what it plays: on its first frame what is there already, then each as the take reaches it. An
 * event that a fast piece plays and no film frame catches comes on where the picture next passes
 * it. What a piece carries on from the one before it is not brought on again; after a jump back
 * it is. A beat's cut is like any other: `seen` goes on from the beat before.
 */
function walk(
  list: readonly Piece[],
  events: readonly TakeEvent[],
  seen: Seen,
  shown: (event: TakeEvent, frame: number) => void,
): void {
  for (const piece of list) {
    const own: Frames[] = piece.lo < piece.hi ? [[piece.lo, piece.hi]] : [];
    if (piece.from >= piece.to) {
      seen.unseen.push(...own);
      continue;
    }
    const first = piece.plate(piece.from);
    if (own.length === 0) {
      // What holds before a first piece plays nothing: it only shows what was still to be seen.
      each(events, seen.unseen, seen.plate, first, (e) => shown(e, piece.from));
      seen.unseen = seen.unseen.flatMap(([lo, hi]): Frames[] => {
        if (first <= seen.plate) return [[lo, hi]];
        const left: Frames = [lo, Math.min(hi, seen.plate + 1)];
        const right: Frames = [Math.max(lo, first + 1), hi];
        return [left, right].filter(([from, to]) => from < to);
      });
      seen.on = first;
      continue;
    }
    const last = piece.plate(piece.to - 1);
    const played = [...seen.unseen, ...own];
    each(events, played, first < seen.on ? -1 : seen.plate, first, (e) => shown(e, piece.from));
    each(events, own, first, last, (e) =>
      shown(
        e,
        firstThat(piece.from, piece.to, (n) => piece.plate(n) >= e.frame),
      ),
    );
    seen.unseen = above(last, played);
    seen.on = last;
    seen.plate = last;
  }
}

/** A cap a film is past, as a miss of the beat that passed it, so a submit says it too. */
function tooMuch(beat: number, message: string): RefusalError {
  const misses = [{ message: `film.json/beats/${beat}/plays (take-cap): ${message}` }];
  return new RefusalError({ error: "validation", message, misses });
}

const named = (beat: string, source: string) =>
  `beat "${shortName(beat)}" source "${shortName(source)}"`;

/**
 * Walks a film's plays, beat after beat in film order, each source going on from where the beat
 * before left it. Returns a play's pieces as drawn. A film may show only so many events.
 */
function filmWalk(fps: number) {
  let left = TAKE_EVENTS_SHOWN_MAX;
  const sources = new Map<string, Seen>();
  return (
    span: Span,
    beat: number,
    play: Playing,
    shown: (event: TakeEvent, frame: number) => void,
  ): Piece[] => {
    let seen = sources.get(play.source);
    if (!seen) {
      seen = notYet();
      sources.set(play.source, seen);
    }
    const list = held(span, pieces(fps, span, play), seen);
    walk(list, play.take.events, seen, (event, frame) => {
      if (left-- <= 0) {
        throw tooMuch(
          beat,
          `${named(span.id, play.source)}: the film plays more than ${TAKE_EVENTS_SHOWN_MAX} ` +
            "events of its takes, counting each piece: cut pieces, or record shorter takes",
        );
      }
      shown(event, frame);
    });
    return list;
  };
}

const EVENT_MARK = /^([a-z0-9]+(?:-[a-z0-9]+)*):(.+)$/;

/**
 * The frame each beat that goes on holds before its first piece, where that is the frame the piece
 * starts from: what it shows is on screen from the beat's first frame, and the walk, which brought
 * it on in an earlier beat, does not show it here. By beat, then source.
 */
function carriedOver(film: BeatFilm, takes: Takes): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const sources = new Map<string, Seen>();
  for (const [i, span] of spans(film).entries()) {
    const holds = new Map<string, number>();
    for (const play of playing(film.beats[i] as BeatFilm["beats"][number], takes)) {
      const seen = sources.get(play.source) ?? notYet();
      sources.set(play.source, seen);
      const own = pieces(film.fps, span, play);
      const list = held(span, own, seen);
      const wait = list.length > own.length ? (list[0] as Piece) : undefined;
      if (wait && wait.lo === own[0]?.lo) holds.set(play.source, wait.lo);
      walk(list, [], seen, () => {});
    }
    out.set(span.id, holds);
  }
  return out;
}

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
  let carried: ReturnType<typeof carriedOver> | undefined;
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
      if (play) {
        walk(pieces(film.fps, own.span, play), [event], notYet(), (_, n) => frames.push(n));
      }
      const where = `beat "${shortName(beat)}"`;
      carried ??= carriedOver(film, takes);
      // Already on the frame the beat waits on: its place is the beat's first frame.
      if (own && frames.length > 0 && carried.get(beat)?.get(source) === event.frame) {
        frames[0] = own.span.from;
      }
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
 * What each beat that plays a recording draws, by its id. Before a beat's first segment of a source
 * one frame holds (`held`); after a segment, its last frame holds.
 */
export function beatTakes(film: BeatFilm, takes: Takes): Map<string, BeatTake> {
  const out = new Map<string, BeatTake>();
  const walked = filmWalk(film.fps);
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
      const list = walked(span, i, play, (event, frame) => {
        if (!KEYS.has(event.kind) || event.key === undefined) return;
        const own = keys.get(frame);
        if (own) own.push(event.key);
        else keys.set(frame, [event.key]);
      });
      const frames: DrawnFrame[] = [];
      let at = 0;
      for (let n = span.from; n < span.to; n++) {
        while (n >= (list[at + 1]?.from ?? Number.POSITIVE_INFINITY)) at++;
        const plate = (list[at] as Piece).plate(n);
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

/**
 * Every key sound of the film, in film order: one for each showing of an event whose beat has one.
 * A beat with no sound still shows what it shows, so the beat after it does not sound that again.
 */
export function takeSoundCues(
  film: BeatFilm,
  beats: Readonly<Record<string, Beat>>,
  takes: Takes,
): TakeSoundCue[] {
  const out: TakeSoundCue[] = [];
  const walked = filmWalk(film.fps);
  for (const [i, span] of spans(film).entries()) {
    const sounds = Object.hasOwn(beats, span.id) ? beats[span.id]?.takeSounds : undefined;
    for (const play of playing(film.beats[i] as BeatFilm["beats"][number], takes)) {
      walked(span, i, play, (event, frame) => {
        const kind = event.kind as SoundedKind;
        const sound = SOUNDED.includes(kind) ? sounds?.[kind] : undefined;
        if (!sound) return;
        if (out.length >= TAKE_SOUNDS_MAX) {
          throw tooMuch(
            i,
            `${named(span.id, play.source)}: more than ${TAKE_SOUNDS_MAX} key sounds: ` +
              "take some kinds out of takeSounds",
          );
        }
        const mark = `${play.source}:${event.id}`;
        out.push({ ...sound, beat: span.id, kind, mark, cue: frame / film.fps });
      });
    }
  }
  return out.sort((a, b) => a.cue - b.cue);
}
