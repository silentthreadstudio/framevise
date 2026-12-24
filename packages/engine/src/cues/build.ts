/**
 * The cue table (plan § 3.3, `cues.json`, derived): every time a beat references (triggers, cues,
 * sfx) resolved to film seconds and snapped to a frame number per format; a cue that names its own
 * time for a format snaps that time in that format. Picture, sound and the sync check read this one
 * table, so they cannot drift. A time is its beat's own, another beat's cue, or a mark of one of
 * the sources given; the resolver knows no kind of source. Pure: the caller reads the film folder
 * and the sources' files, validates them (`validateFilm`), and writes the table.
 *
 * A film may come from a stranger, so what it can cost is bounded here: the length of a name, which
 * the table and the issues repeat, the issues listed, the cues in a chain, which is followed on a
 * stack of the resolver's own, and the size of the table while it is built. The limits of names and
 * lists are `validateFilm`'s (`@framevise/spec`).
 */
import {
  type Beat,
  type BeatFilm,
  type CueTime,
  type FormatCueTime,
  type FormatId,
  jsonPointer,
  MARK_MAX,
  Misses,
  NAME_MAX,
  shortName,
} from "@framevise/spec";

export type CueRule =
  | "unknown-beat"
  | "unknown-mark"
  | "unplaced-word"
  | "unplaced-event"
  | "list-cue"
  | "mark-cycle"
  | "long-name"
  | "long-chain"
  | "table-too-large"
  | "more";

/** The most cues one time may be followed through. */
const CHAIN_MAX = 2000;
/** The most a table may hold, which is the most of `cues.json` a check reads. */
const TABLE_MAX_BYTES = 4 * 2 ** 20;

export interface CueIssue {
  rule: CueRule;
  /** The file holding the reference, relative to the film folder: `beats/<id>/beat.json`. */
  file: string;
  /** Where in that file, as a JSON Pointer. */
  path: string;
  message: string;
}

/** Why each trigger or cue that failed did, by its file and then its path. */
export type Causes = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** The places a reader of the causes looks up: a trigger's or a cue's own. */
const LOOKED_UP = /^\/(?:triggers|cues)\/[^/]*$/;
const allCauses = new WeakMap<readonly CueIssue[], Causes>();

/**
 * The first cause at every trigger and cue of the resolving that gave `issues`, the ones that list
 * leaves out included: a list is bounded for a reader, and a cause is looked up here.
 */
export function causesOf(issues: readonly CueIssue[]): Causes {
  return allCauses.get(issues) ?? new Map();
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
  /**
   * For a mark each beat places for itself: its film seconds in `beat`, or why it has none there;
   * undefined for a mark that is not one of its own.
   */
  within?(beat: string, mark: string): { t: number } | { rule: CueRule; why: string } | undefined;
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

/** A beat's `beat.json` in the film folder, from the `dir` its entry in film.json gives. */
export function beatFile(ref: { id: string; dir?: unknown }): string {
  const dir = typeof ref.dir === "string" ? ref.dir : `beats/${ref.id}`;
  return `${dir.replace(/\/?$/, "/")}beat.json`;
}

const BEAT_CUE = /^beat:([^.]+)\.cue:(.+)$/;

const keysOf = (x: unknown) => (typeof x === "object" && x !== null ? Object.keys(x) : []);

/**
 * An issue for each name over `NAME_MAX`, naming its field with the name cut short. It takes the
 * beats as parsed, whatever their shape, so a caller may ask before it validates them.
 */
export function longNames(
  refs: readonly unknown[],
  beats: Readonly<Record<string, unknown>>,
): CueIssue[] {
  const issues = new Misses<CueIssue>();
  const look = (name: unknown, file: string, path: readonly PropertyKey[]) => {
    if (typeof name !== "string" || name.length <= NAME_MAX) return;
    const message = `this name is longer than ${NAME_MAX} characters: shorten it`;
    issues.add("long-name", () => ({ rule: "long-name", file, path: jsonPointer(path), message }));
  };
  const seen = new Set<string>();
  refs.forEach((ref, i) => {
    const { id, dir } = (ref ?? {}) as { id?: unknown; dir?: unknown };
    if (typeof id !== "string") return;
    look(id, "film.json", ["beats", i, "id"]);
    if (id.length > NAME_MAX || seen.has(id) || !Object.hasOwn(beats, id)) return;
    seen.add(id);
    const file = beatFile({ id, dir });
    const { triggers, cues, sfx } = (beats[id] ?? {}) as Record<string, unknown>;
    for (const name of keysOf(triggers)) look(name, file, ["triggers", name]);
    for (const name of keysOf(cues)) look(name, file, ["cues", name]);
    if (!Array.isArray(sfx)) return;
    sfx.forEach((s, k) => {
      look((s as { id?: unknown } | null)?.id, file, ["sfx", k, "id"]);
    });
  });
  return issues.list();
}

/** Film seconds, and the formats where a per-format cue time moves them. */
interface Times {
  t: number;
  formats: Partial<Record<FormatId, number>>;
  /** How many cues were followed to reach it. */
  deep: number;
}

const at = (t: number): Times => ({ t, formats: {}, deep: 0 });
const shift = (x: Times, by: number): Times => ({
  ...x,
  t: x.t + by,
  formats: Object.fromEntries(Object.entries(x.formats).map(([f, t]) => [f, t + by])),
});

/** The resolving of one time, which `yield`s each other time it needs and is answered with it. */
type Step = Generator<Step, Times | null, Times | null>;

/** Runs a step and those it asks for in a loop: a long chain of cues takes no call stack. */
function run(first: Step): Times | null {
  const stack = [first];
  let answer: Times | null = null;
  for (;;) {
    const next = (stack.at(-1) as Step).next(answer);
    if (!next.done) {
      stack.push(next.value);
      answer = null;
      continue;
    }
    stack.pop();
    if (stack.length === 0) return next.value;
    answer = next.value;
  }
}

/** Resolves every reference; a reference that cannot resolve is an issue and stays out of the table. */
export function resolveCues(input: ResolveInput): { table: CueTable; issues: CueIssue[] } {
  const { film, beats, sources } = input;
  const long = longNames(film.beats, beats);
  if (long.length > 0) return { table: { fps: film.fps, marks: {}, cues: [] }, issues: long };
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

  const issues = new Misses<CueIssue>();
  const causes = new Map<string, Map<string, string>>();
  const issue = (rule: CueRule, file: string, path: string, message: string) => {
    issues.add(rule, () => ({ rule, file, path, message }));
    // A time a format names is under its cue: `/cues/<name>/formats/<format>`.
    const cut = path.lastIndexOf("/formats/");
    const place = cut < 0 ? path : path.slice(0, cut);
    if (LOOKED_UP.test(place)) {
      const own = causes.get(file) ?? new Map<string, string>();
      causes.set(file, own);
      if (!own.has(place)) own.set(place, message);
    }
    return null;
  };
  // Own keys only: a beat or cue named `constructor` must not find Object.prototype.
  const beatOf = (id: string) => (Object.hasOwn(beats, id) ? beats[id] : undefined);
  const files = new Map(film.beats.map((r) => [r.id, beatFile(r)]));
  const fileOf = (id: string) => files.get(id) ?? beatFile({ id });
  /** Film seconds of each `beat:<id>.cue:<name>` mark once resolved; null when it failed. */
  const named = new Map<string, Times | null>();

  /**
   * A cue's time with the times it names per format: each declared format the `formats` map
   * names takes its own time, the rest the single time. Null when any of them fails.
   */
  function* timesOf(
    beatId: string,
    time: FormatCueTime,
    file: string,
    path: string,
    chain: readonly string[],
  ): Step {
    const single = yield timeOf(beatId, time, file, path, chain);
    const own = time.formats;
    if (own === undefined) return single;
    let failed = single === null;
    const out: Times = {
      t: single?.t ?? 0,
      formats: { ...single?.formats },
      deep: single?.deep ?? 0,
    };
    for (const f of formats) {
      const x = own[f];
      if (x === undefined) continue;
      const moved = yield timeOf(beatId, x, file, `${path}/formats/${f}`, chain);
      if (moved === null) failed = true;
      else {
        out.formats[f] = moved.formats[f] ?? moved.t;
        out.deep = Math.max(out.deep, moved.deep);
      }
    }
    return failed ? null : out;
  }

  function* timeOf(
    beatId: string,
    time: CueTime,
    file: string,
    path: string,
    chain: readonly string[],
  ): Step {
    if ("t" in time) return at((starts.get(beatId) ?? 0) + time.t);
    const { mark } = time;
    const offset = time.offset ?? 0;

    const placed = placedMarks.get(mark);
    if (placed !== undefined) return at(placed + offset);
    const shown = shortName(mark, MARK_MAX);

    const ref = BEAT_CUE.exec(mark);
    if (ref?.[1] !== undefined && ref[2] !== undefined) {
      const [, id, name] = ref;
      const cues = beatOf(id)?.cues;
      const target = cues && Object.hasOwn(cues, name) ? cues[name] : undefined;
      if (target === undefined || !starts.has(id)) {
        return issue("unknown-mark", file, path, `"${shown}" names a cue no beat declares`);
      }
      if (Array.isArray(target)) {
        return issue("list-cue", file, path, `"${shown}" names a cue that lists several times`);
      }
      if (chain.includes(mark)) {
        return issue("mark-cycle", file, path, `"${shown}" leads back to itself`);
      }
      const tooLong = () => {
        const why = `"${shown}" makes a chain of more than ${CHAIN_MAX} cues timed from one another`;
        return issue("long-chain", file, path, `${why}: give one of them its own time`);
      };
      if (!named.has(mark)) {
        // On the way down too, so a chain is never followed, nor copied, further than this.
        if (chain.length >= CHAIN_MAX) return tooLong();
        const path = jsonPointer(["cues", name]);
        named.set(mark, yield timesOf(id, target, fileOf(id), path, [...chain, mark]));
      }
      const base = named.get(mark) ?? null;
      if (base === null) return null;
      // However the cues are ordered: one resolved earlier counts what it followed then.
      if (base.deep >= CHAIN_MAX) return tooLong();
      return { ...shift(base, offset), deep: base.deep + 1 };
    }

    for (const source of sources) {
      const own = source.within?.(beatId, mark);
      if (own && "t" in own) return at(own.t + offset);
      const gap = own ?? source.missing(mark);
      if (gap) return issue(gap.rule, file, path, `"${shown}": ${gap.why}`);
    }
    return issue("unknown-mark", file, path, `"${shown}" names a mark no source of the film emits`);
  }

  const marks = Object.fromEntries([...placedMarks].map(([m, t]) => [m, resolved(at(t))]));
  const size = (x: unknown) => Buffer.byteLength(JSON.stringify(x, null, 2));
  /** Under what the written table will take, which is indented further. */
  let bytes = size(marks);
  let full = false;
  const cues: Cue[] = [];
  for (const ref of film.beats) {
    if (full) break;
    const beat = beatOf(ref.id);
    const file = fileOf(ref.id);
    if (!beat) {
      issue(
        "unknown-beat",
        file,
        "",
        `beat "${shortName(ref.id)}" is in film.json but was not read`,
      );
      continue;
    }
    const add = (
      kind: Cue["kind"],
      name: string,
      time: CueTime,
      path: readonly PropertyKey[],
      index?: number,
    ) => {
      if (full) return;
      const t = run(timeOf(ref.id, time, file, jsonPointer(path), []));
      if (t === null) return;
      const cue: Cue = {
        beat: ref.id,
        kind,
        name,
        ...(index === undefined ? {} : { index }),
        ...resolved(t),
      };
      bytes += size(cue);
      if (bytes <= TABLE_MAX_BYTES) {
        cues.push(cue);
        return;
      }
      full = true;
      const message = "the cue table passes 4 MiB here, the most a check reads: use fewer cues";
      issue("table-too-large", file, jsonPointer(path), message);
    };
    for (const [name, time] of Object.entries(beat.triggers)) {
      add("trigger", name, time, ["triggers", name]);
    }
    for (const [name, time] of Object.entries(beat.cues)) {
      if (Array.isArray(time)) {
        for (const [i, x] of time.entries()) add("cue", name, x, ["cues", name, i], i);
      } else {
        // Through the mark, so a cue other beats reference resolves (and reports) once.
        add("cue", name, { mark: `beat:${ref.id}.cue:${name}` }, ["cues", name]);
      }
    }
    beat.sfx.forEach((s, i) => {
      add("sfx", s.id, s.at, ["sfx", i, "at"]);
    });
  }

  const listed = issues.list();
  allCauses.set(listed, causes);
  return { table: { fps: film.fps, marks, cues }, issues: listed };
}
