/**
 * The cue table (plan § 3.3, `cues.json`, derived): every time a beat references (triggers, cues,
 * sfx) resolved to film seconds and snapped to a frame number per format; a cue that names its own
 * time for a format snaps that time in that format. Picture, sound and the sync check read this one
 * table, so they cannot drift. A time is its beat's own, another beat's cue, or a mark of one of
 * the sources given; the resolver knows no kind of source. Pure: the caller reads the film folder
 * and the sources' files, validates them (`validateFilm`), and writes the table.
 */
import type { Beat, BeatFilm, CueTime, FormatCueTime, FormatId } from "@framevise/spec";

export type CueRule = "unknown-beat" | "unknown-mark" | "unplaced-word" | "list-cue" | "mark-cycle";

export interface CueIssue {
  rule: CueRule;
  /** The file holding the reference, relative to the film folder: `beats/<id>/beat.json`. */
  file: string;
  /** Where in that file, as a JSON Pointer. */
  path: string;
  message: string;
}

/** A film time and the frame it lands on in each format the film declares. */
export interface Resolved {
  /** Film seconds, before snapping. */
  t: number;
  /**
   * Film seconds in each declared format whose cue names its own time there, through a `formats`
   * map on the cue or on a cue it references. Every other format is at `t`.
   */
  formats?: Partial<Record<FormatId, number>>;
  frames: Partial<Record<FormatId, number>>;
}

export interface Cue extends Resolved {
  beat: string;
  kind: "trigger" | "cue" | "sfx";
  /** The trigger or cue name, or the effect's id. */
  name: string;
  /** The position in a cue that lists several times. */
  index?: number;
}

/**
 * One kind of thing that brings its own time, such as a voice: the marks it places, and why it has
 * no mark of its own that it could not place.
 */
export interface MarkSource {
  /** Film seconds of each mark it places, keyed as beats name it. */
  marks: ReadonlyMap<string, number>;
  /** Why it cannot place `mark`, when that is one of its own; else undefined. */
  missing(mark: string): { rule: CueRule; why: string } | undefined;
}

export interface CueTable {
  fps: number;
  /** Every mark the sources place on the film, such as `voice:w12.start`. */
  marks: Record<string, Resolved>;
  /** Every time the beats reference, in film order, then triggers, cues and sfx per beat. */
  cues: Cue[];
}

export interface ResolveInput {
  film: BeatFilm;
  /**
   * Each `beats/<id>/beat.json`, parsed, keyed by beat id. A beat the film declares but this
   * leaves out is an `unknown-beat` issue, and none of its times reach the table.
   */
  beats: Record<string, Beat>;
  /** The sources' marks; with none, only beat cues place a mark. */
  sources: readonly MarkSource[];
}

/**
 * The frame a film time lands on: the nearest, ties going up. The product is rounded to six
 * places first so float noise (5.1 s × 30 = 152.99999999999997) cannot tip a tie.
 */
export function toFrame(t: number, fps: number): number {
  return Math.round(Number((t * fps).toFixed(6)));
}

const beatFile = (id: string) => `beats/${id}/beat.json`;
const pointer = (path: readonly PropertyKey[]) =>
  path.map((p) => `/${String(p).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
const BEAT_CUE = /^beat:([^.]+)\.cue:(.+)$/;

/** Film seconds, and the formats where a per-format cue time moves them. */
interface Times {
  t: number;
  formats: Partial<Record<FormatId, number>>;
}

const at = (t: number): Times => ({ t, formats: {} });
const shift = (x: Times, by: number): Times => ({
  t: x.t + by,
  formats: Object.fromEntries(Object.entries(x.formats).map(([f, t]) => [f, t + by])),
});

/** Resolves every reference; a reference that cannot resolve is an issue and stays out of the table. */
export function resolveCues(input: ResolveInput): { table: CueTable; issues: CueIssue[] } {
  const { film, beats, sources } = input;
  const formats = Object.keys(film.formats) as FormatId[];
  const resolved = ({ t, formats: own }: Times): Resolved => ({
    t,
    ...(Object.keys(own).length > 0 ? { formats: own } : {}),
    frames: Object.fromEntries(formats.map((f) => [f, toFrame(own[f] ?? t, film.fps)])),
  });
  const placedMarks = new Map(sources.flatMap((s) => [...s.marks]));
  const starts = new Map<string, number>();
  let start = 0;
  for (const ref of film.beats) {
    starts.set(ref.id, start);
    start += ref.dur;
  }

  const issues: CueIssue[] = [];
  const issue = (rule: CueRule, file: string, path: string, message: string) => {
    issues.push({ rule, file, path, message });
    return null;
  };
  // Own keys only: a beat or cue named `constructor` must not find Object.prototype.
  const beatOf = (id: string) => (Object.hasOwn(beats, id) ? beats[id] : undefined);
  /** Film seconds of each `beat:<id>.cue:<name>` mark once resolved; null when it failed. */
  const named = new Map<string, Times | null>();

  /**
   * A cue's time with the times it names per format: each declared format the `formats` map
   * names takes its own time, the rest the single time. Null when any of them fails.
   */
  function timesOf(
    beatId: string,
    time: FormatCueTime,
    file: string,
    path: string,
    chain: readonly string[],
  ): Times | null {
    const single = timeOf(beatId, time, file, path, chain);
    const own = time.formats;
    if (own === undefined) return single;
    let failed = single === null;
    const out: Times = { t: single?.t ?? 0, formats: { ...single?.formats } };
    for (const f of formats) {
      const x = own[f];
      if (x === undefined) continue;
      const moved = timeOf(beatId, x, file, `${path}/formats/${f}`, chain);
      if (moved === null) failed = true;
      else out.formats[f] = moved.formats[f] ?? moved.t;
    }
    return failed ? null : out;
  }

  function timeOf(
    beatId: string,
    time: CueTime,
    file: string,
    path: string,
    chain: readonly string[],
  ): Times | null {
    if ("t" in time) return at((starts.get(beatId) ?? 0) + time.t);
    const { mark } = time;
    const offset = time.offset ?? 0;

    const placed = placedMarks.get(mark);
    if (placed !== undefined) return at(placed + offset);

    const ref = BEAT_CUE.exec(mark);
    if (ref?.[1] !== undefined && ref[2] !== undefined) {
      const [, id, name] = ref;
      const cues = beatOf(id)?.cues;
      const target = cues && Object.hasOwn(cues, name) ? cues[name] : undefined;
      if (target === undefined || !starts.has(id)) {
        return issue("unknown-mark", file, path, `"${mark}" names a cue no beat declares`);
      }
      if (Array.isArray(target)) {
        return issue("list-cue", file, path, `"${mark}" names a cue that lists several times`);
      }
      if (chain.includes(mark)) {
        return issue("mark-cycle", file, path, `"${mark}" leads back to itself`);
      }
      if (!named.has(mark)) {
        named.set(
          mark,
          timesOf(id, target, beatFile(id), pointer(["cues", name]), [...chain, mark]),
        );
      }
      const base = named.get(mark) ?? null;
      return base === null ? null : shift(base, offset);
    }

    for (const source of sources) {
      const gap = source.missing(mark);
      if (gap) return issue(gap.rule, file, path, `"${mark}": ${gap.why}`);
    }
    return issue("unknown-mark", file, path, `"${mark}" names a mark no source of the film emits`);
  }

  const cues: Cue[] = [];
  for (const ref of film.beats) {
    const beat = beatOf(ref.id);
    const file = beatFile(ref.id);
    if (!beat) {
      issue("unknown-beat", file, "", `beat "${ref.id}" is in film.json but was not read`);
      continue;
    }
    const add = (kind: Cue["kind"], name: string, t: Times | null, index?: number) => {
      if (t !== null)
        cues.push({
          beat: ref.id,
          kind,
          name,
          ...(index === undefined ? {} : { index }),
          ...resolved(t),
        });
    };
    for (const [name, time] of Object.entries(beat.triggers)) {
      add("trigger", name, timeOf(ref.id, time, file, pointer(["triggers", name]), []));
    }
    for (const [name, time] of Object.entries(beat.cues)) {
      if (Array.isArray(time)) {
        time.forEach((x, i) => {
          add("cue", name, timeOf(ref.id, x, file, pointer(["cues", name, i]), []), i);
        });
      } else {
        // Through the mark, so a cue other beats reference resolves (and reports) once.
        add(
          "cue",
          name,
          timeOf(ref.id, { mark: `beat:${ref.id}.cue:${name}` }, file, pointer(["cues", name]), []),
        );
      }
    }
    beat.sfx.forEach((s, i) => {
      add("sfx", s.id, timeOf(ref.id, s.at, file, pointer(["sfx", i, "at"]), []));
    });
  }

  const marks = Object.fromEntries([...placedMarks].map(([m, t]) => [m, resolved(at(t))]));
  return { table: { fps: film.fps, marks, cues }, issues };
}
