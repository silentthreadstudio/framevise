/**
 * Validates a film in two steps (ADR 002): the shape of each file, then the rules that span files,
 * which JSON Schema cannot express. Pure: the caller reads the folder and resolves the sources' marks.
 */
import type { z } from "zod";
import { Beat } from "./beat.ts";
import { type CueTime, type FormatId, type Segment, segmentEnd } from "./common.ts";
import {
  BeatFilm,
  type BlackSpan,
  beatPlays,
  type Film,
  filmSources,
  SOURCES_OF_A_KIND_MAX,
  type StillSpan,
  type Window,
  WindowedFilm,
} from "./film.ts";

export type IssueRule =
  | "shape"
  | "missing-beat"
  | "duplicate-id"
  | "format-root"
  | "undeclared-format"
  | "unknown-mark"
  | "unknown-source"
  | "unknown-text"
  | "source"
  | "plays"
  | "window-range"
  | "window-overlap"
  | "black-range"
  | "still-range"
  | "still-order"
  /** The line that counts the issues an answer leaves out. */
  | "more";

export interface Issue {
  rule: IssueRule;
  /** The file, relative to the film folder: `film.json` or `beats/<id>/beat.json`. */
  file: string;
  /** Where in that file, as a JSON Pointer. */
  path: string;
  message: string;
}

export interface FilmInput {
  /** The parsed `film.json`. */
  film: unknown;
  /** Each parsed `beats/<id>/beat.json`, keyed by beat id. */
  beats?: Record<string, unknown>;
  /** Every mark the sources emit (`voice:w12.start`, …). Beat cues are added from the beats. */
  marks?: Iterable<string>;
}

/*
 * A film may come from a stranger, so nothing a message repeats of it grows with it: a name is cut
 * and a list is counted. `validateFilm` and `framevise cues build` share these limits.
 */

/** The longest a beat id, a trigger or cue name, or an effect id may be and be repeated whole. */
export const NAME_MAX = 200;
/** The most a mark is repeated whole: `beat:<id>.cue:<name>` with both at `NAME_MAX`, and room. */
export const MARK_MAX = 2 * NAME_MAX + 20;
/** The most issues or misses one answer lists, before it says how many more there are. */
export const MISSES_MAX = 100;
/** The most names one message lists, before it says how many more there are. */
const NAMES_MAX = 10;

/** The end of a cut name that is kept, so that names alike at the start stay apart. */
const TAIL = 15;
/** Far enough before a cut to find where the character there starts. */
const AROUND = 256;
/** The most half flags walked back through to find how they pair up: a thousand flags. */
const FLAGS_MAX = 2_000;
const characters = new Intl.Segmenter();

/** Whether a regional indicator, half of a flag, starts at `i`. */
function halfFlag(text: string, i: number): boolean {
  const low = text.charCodeAt(i + 1);
  return text.charCodeAt(i) === 0xd83c && low >= 0xdde6 && low <= 0xddff;
}

/** `at`, moved off the second half of a surrogate pair. */
const codePoint = (text: string, at: number) =>
  (text.codePointAt(at - 1) ?? 0) > 0xffff ? at - 1 : at;

/**
 * The character, as a reader sees one, that holds position `at`: where it starts and ends. Only
 * a fixed stretch around `at` is read, so a cut costs the same however long the text is and
 * whatever it is made of. In a run of `FLAGS_MAX` half flags or more, how they pair up is not known:
 * the answer is then the code point at `at`, which may be half a flag.
 */
function characterAt(text: string, at: number): [start: number, end: number] {
  let from = Math.max(0, at - AROUND);
  if (halfFlag(text, from - 1)) from--;
  // Flags pair up from the start of their run: an odd number before `from` puts it inside one.
  let before = 0;
  while (before < FLAGS_MAX && halfFlag(text, from - 2 * (before + 1))) before++;
  if (before === FLAGS_MAX) {
    const start = codePoint(text, at);
    return [start, start === at ? at : start + 2];
  }
  if (before % 2 === 1) from -= 2;
  const found = characters.segment(text.slice(from, at + AROUND)).containing(at - from);
  if (!found) return [at, at];
  return [from + found.index, from + found.index + found.segment.length];
}

/**
 * `name` as a message repeats it: whole up to `max` characters, else its first `head` and its last
 * few with `…` between, cut between characters as a reader sees them. A single character longer
 * than what is kept is cut between code points.
 */
export function shortName(name: string, max: number = NAME_MAX, head = 24): string {
  if (name.length <= max) return name;
  const [before] = characterAt(name, head);
  const start = before > 0 ? before : codePoint(name, head);
  const tail = name.length - TAIL;
  const [first, next] = characterAt(name, tail);
  const end = first === tail ? tail : next < name.length ? next : codePoint(name, tail);
  return `${name.slice(0, start)}…${name.slice(end)}`;
}

/** A JSON Pointer (RFC 6901), each name in it cut as `shortName` cuts it. */
export const jsonPointer = (path: readonly PropertyKey[]) =>
  path.map((p) => `/${shortName(String(p)).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

/** A caller may keep only these, so they are listed and counted apart from the rest. */
const ofForm = (rule: string) => rule === "shape" || rule === "source";

/**
 * The issues or misses of one answer: at most `MISSES_MAX` of film.json's shape and sources and as
 * many of the rest, then a line for each that counts what it leaves out. When some are left out,
 * the first of each rule leads, so no kind of fault hides behind another. It holds what it may
 * list and counts the others, so an answer is all it is for: what decides or looks up reads the
 * misses as they are made.
 */
export class Misses<T extends { rule: string; file: string; path: string; message: string }> {
  private readonly kept: T[] = [];
  /** The first of each rule that came after its group was full. */
  private readonly late: T[] = [];
  private readonly rules = new Set<string>();
  private form = 0;
  private rest = 0;

  /** Counts a miss of `rule`, and has `write` make it only when it is held. */
  add(rule: T["rule"], write: () => T): void {
    const total = ofForm(rule) ? ++this.form : ++this.rest;
    const fresh = !this.rules.has(rule);
    this.rules.add(rule);
    if (total <= MISSES_MAX) this.kept.push(write());
    else if (fresh) this.late.push(write());
  }

  /** How many misses are held. */
  get held(): number {
    return this.kept.length + this.late.length;
  }

  list(): T[] {
    const { form, rest } = this;
    if (form <= MISSES_MAX && rest <= MISSES_MAX) return this.kept;
    const seen = new Set<string>();
    const firsts: T[] = [];
    const others: T[] = [];
    for (const miss of [...this.kept, ...this.late]) {
      (seen.has(miss.rule) ? others : firsts).push(miss);
      seen.add(miss.rule);
    }
    const room = { form: MISSES_MAX, rest: MISSES_MAX };
    const shown = [...firsts, ...others].filter(
      (m) => room[ofForm(m.rule) ? "form" : "rest"]-- > 0,
    );
    const count = (rule: string, total: number, what: string) => {
      if (total <= MISSES_MAX) return;
      const message = `and ${total - MISSES_MAX} more ${what}are not listed: fix these first`;
      shown.push({ ...(shown[0] as T), rule, file: FILM, path: "", message });
    };
    // Under the rule `shape`, so that a caller which keeps the form's faults keeps their count.
    count("shape", form, "shape or source faults ");
    count("more", rest, "");
    return shown;
  }
}

const FILM = "film.json";
const beatFile = (id: string) => `beats/${shortName(id)}/beat.json`;

/** Zod's message, but for unknown keys too many or too long to repeat. */
function shapeMessage(issue: z.core.$ZodIssue): string {
  if (issue.code !== "unrecognized_keys") return issue.message;
  const { keys } = issue;
  if (keys.length <= NAMES_MAX && keys.every((k) => k.length <= NAME_MAX)) return issue.message;
  const named = keys.slice(0, NAMES_MAX).map((k) => `"${shortName(k)}"`);
  const more = keys.length > NAMES_MAX ? ` and ${keys.length - NAMES_MAX} more` : "";
  return `Unrecognized key${keys.length > 1 ? "s" : ""}: ${named.join(", ")}${more}`;
}

function shapeIssues(issues: Misses<Issue>, file: string, error: z.ZodError): void {
  for (const i of error.issues) {
    issues.add("shape", () => ({
      rule: "shape",
      file,
      path: jsonPointer(i.path),
      message: shapeMessage(i),
    }));
  }
}

/**
 * Parses film.json against the one branch its `beats` or `composition` key picks, so a shape error
 * lands on its field with its reason, not as the union's "Invalid input" at the root. For any
 * JSON-parsed film.json it accepts exactly what `Film` accepts: each branch is strict, so only the
 * picked one could pass. It reads own keys only, so a hand-built object with an inherited `beats` or
 * a non-enumerable `composition` is refused where `Film` would accept it. A film.json it refuses
 * leaves its faults in `issues` and gives nothing.
 */
function parseFilm(issues: Misses<Issue>, raw: unknown): Film | undefined {
  const isObject = typeof raw === "object" && raw !== null && !Array.isArray(raw);
  const beats = isObject && Object.hasOwn(raw, "beats");
  const composition = isObject && Object.hasOwn(raw, "composition");
  if (isObject && beats === composition) {
    const message = beats
      ? "a film has beats or a composition, never both"
      : "a film needs beats or a composition";
    issues.add("shape", () => ({ rule: "shape", file: FILM, path: "", message }));
    return undefined;
  }
  // A film.json that is not an object fails either branch the same way.
  const film = (composition ? WindowedFilm : BeatFilm).safeParse(raw);
  if (film.success) return film.data;
  shapeIssues(issues, FILM, film.error);
  return undefined;
}

/**
 * Returns the issues found; an empty list means the film is valid. The list is an answer for a
 * reader, bounded as `Misses` bounds it.
 */
export function validateFilm(
  input: FilmInput,
  /** How long each source's take runs, in seconds, by source id, for those that are known. */
  lengths: Readonly<Record<string, number>> = {},
): Issue[] {
  const issues = new Misses<Issue>();
  const film = parseFilm(issues, input.film);
  if (!film) return issues.list();
  const add = (found: readonly Issue[]) => {
    for (const issue of found) issues.add(issue.rule, () => issue);
  };

  const declared = Object.keys(film.formats) as FormatId[];
  const black = blackIssues(film.intendedBlack ?? []);
  if ("composition" in film) {
    const end = Math.max(...film.composition.windows.map((w) => w.to));
    add(missingRoots(FILM, "/composition/roots", film.composition.roots, declared));
    add(windowIssues(film.composition.windows));
    add(black);
    add(sourceIssues(film));
    add(stillIssues(film.intendedStill ?? [], end));
    return issues.list();
  }

  const end = film.beats.reduce((t, b) => t + b.dur, 0);
  add(black);
  add(stillIssues(film.intendedStill ?? [], end));
  add(sourceIssues(film));
  const declaredBeats = new Set<string>();
  const beats = new Map<string, Beat>();
  film.beats.forEach((ref, i) => {
    if (declaredBeats.has(ref.id)) {
      add([dup(FILM, `/beats/${i}/id`, "beat", ref.id)]);
      return;
    }
    declaredBeats.add(ref.id);
    // Refused unread, as `cues build` refuses it: every cue's mark below would repeat the id.
    if (ref.id.length > NAME_MAX) {
      issues.add("shape", () => ({
        rule: "shape",
        file: FILM,
        path: `/beats/${i}/id`,
        message: `this name is longer than ${NAME_MAX} characters: shorten it`,
      }));
      return;
    }
    add(playIssues(film, ref, i, lengths));
    // Own keys only: a beat id such as `constructor` must not find Object.prototype.
    const raw = Object.hasOwn(input.beats ?? {}, ref.id) ? input.beats?.[ref.id] : undefined;
    if (raw === undefined) {
      issues.add("missing-beat", () => ({
        rule: "missing-beat",
        file: beatFile(ref.id),
        path: "",
        message: `beat "${shortName(ref.id)}" is declared in film.json but has no beat.json`,
      }));
      return;
    }
    const beat = Beat.safeParse(raw);
    if (beat.success) beats.set(ref.id, beat.data);
    else shapeIssues(issues, beatFile(ref.id), beat.error);
  });

  const known = new Set(input.marks ?? []);
  for (const [id, beat] of beats) {
    for (const cue of Object.keys(beat.cues)) known.add(`beat:${id}.cue:${cue}`);
  }

  // A beat already reported as missing or misshapen would only repeat itself as unknown marks.
  const unreadable = (mark: string) => {
    const id = /^beat:([^.]+)\./.exec(mark)?.[1];
    return id !== undefined && declaredBeats.has(id) && !beats.has(id);
  };

  /** What may start a mark: each source's id, a beat's cues and data series. */
  const prefixes = new Set(["beat", "data", ...filmSources(film).map((s) => s.id)]);
  for (const [id, beat] of beats) {
    add(missingRoots(beatFile(id), "/roots", beat.roots, declared));
    add(undeclaredFormats(beatFile(id), beat, declared));
    add(unknownText(beatFile(id), beat, film.world.text));
    for (const [path, time] of cueTimes(beat, declared)) {
      if ("mark" in time && !known.has(time.mark) && !unreadable(time.mark)) {
        const prefix = time.mark.slice(0, time.mark.indexOf(":"));
        const sourced = prefixes.has(prefix);
        const rule = sourced ? "unknown-mark" : "unknown-source";
        issues.add(rule, () => {
          const mark = shortName(time.mark, MARK_MAX);
          return {
            rule,
            file: beatFile(id),
            path: jsonPointer(path),
            message: sourced
              ? `"${mark}" names a mark the sources and the beats do not emit`
              : `"${mark}" starts with "${shortName(prefix)}", which is no source of this film`,
          };
        });
      }
    }
  }
  return issues.list();
}

function missingRoots(
  file: string,
  at: string,
  roots: Partial<Record<FormatId, string>>,
  declared: readonly FormatId[],
): Issue[] {
  return declared
    .filter((f) => roots[f] === undefined)
    .map((f) => ({
      rule: "format-root",
      file,
      path: `${at}/${f}`,
      message: `the film declares format ${f} but this has no root for it`,
    }));
}

/** One form or the other, ids that keep marks apart, and no more sources than are read. */
function sourceIssues({ timeline, sources }: Film): Issue[] {
  const issues: Issue[] = [];
  const issue = (path: string, message: string) => {
    issues.push({ rule: "source", file: FILM, path, message });
  };
  if (timeline && sources) {
    const message =
      "a film has `sources` or the old `timeline`, never both: remove `timeline`, " +
      "keeping a voice driver there as a source with the id voice";
    issue("/sources", message);
  }
  const seen = new Set<string>();
  const counts = { voice: 0, recording: 0 };
  (sources ?? []).forEach(({ id, kind }, i) => {
    const path = `/sources/${i}/id`;
    if (id === "beat" || id === "data") issue(path, `"${id}" is reserved, so no source takes it`);
    if (seen.has(id)) issue(path, `source id "${shortName(id)}" is used twice`);
    seen.add(id);
    if (++counts[kind] === SOURCES_OF_A_KIND_MAX + 1) {
      issue(`/sources/${i}`, `a film lists at most ${SOURCES_OF_A_KIND_MAX} of the kind ${kind}`);
    }
  });
  return issues;
}

/** A time as a message says it: enough places that two that differ read as different. */
const seconds = (t: number) => `${Number(t.toFixed(6))} s`;

/** Half a millisecond: less than this into the piece before is rounding. */
const GRACE = 0.0005;
/**
 * An end written up to this far past the take's is played to the take's end: a length rounded
 * up in a film already made is no reason to refuse it.
 */
const PAST_TAKE = 0.05;

/**
 * What one piece of a beat may not ask: to read past its take's end, or to start when its beat is
 * over. Either would be heard or seen by nobody, and nobody would be told.
 */
function pieceFaults(
  { to, at }: Segment,
  length: number | undefined,
  dur: number,
): { past?: string; late?: string } {
  return {
    ...(length !== undefined && to > length + PAST_TAKE
      ? { past: `reads to ${seconds(to)}, past the end of its take at ${seconds(length)}` }
      : {}),
    ...(at >= dur - 1e-6
      ? { late: `starts at ${seconds(at)}, at or after the beat's end at ${seconds(dur)}` }
      : {}),
  };
}

/**
 * What one beat plays: sources the film lists, once each, a recording with its take, a voice at
 * rate 1, and segments that end after they start, within the take and the beat, never two at once.
 */
function playIssues(
  film: BeatFilm,
  ref: BeatFilm["beats"][number],
  i: number,
  lengths: Readonly<Record<string, number>>,
): Issue[] {
  const issues: Issue[] = [];
  const issue = (path: string, message: string) => {
    issues.push({ rule: "plays", file: FILM, path: `/beats/${i}${path}`, message });
  };
  const beat = `beat "${shortName(ref.id)}"`;
  const sources = new Map(filmSources(film).map((s) => [s.id, s]));
  const voiced = [...sources.values()].some((s) => s.kind === "voice");
  if (ref.voice && (voiced || sources.has("voice")) && sources.get("voice")?.kind !== "voice") {
    const why = 'has a "voice" slice, which is of the voice with the id voice, and there is none';
    issue("/voice", `${beat} ${why}: place the source you mean in the beat's "plays"`);
  }
  const lengthOf = (source: string) =>
    Object.hasOwn(lengths, source) ? lengths[source] : undefined;
  // The old slice is held to the same two ends as a listed piece.
  const [slice] = beatPlays({ voice: ref.voice });
  if (slice && sources.get("voice")?.kind === "voice") {
    const who = `${beat} source "voice": its "voice" slice`;
    const { past, late } = pieceFaults(slice.segments[0] as Segment, lengthOf("voice"), ref.dur);
    if (past) issue("/voice", `${who} ${past}: lower the slice's end`);
    if (late) issue("/voice", `${who} ${late}: lower its "at" or lengthen the beat`);
  }
  const seen = new Set(ref.voice ? ["voice"] : []);
  (ref.plays ?? []).forEach(({ source, segments }, j) => {
    const at = `/plays/${j}`;
    const who = `${beat} source "${shortName(source)}"`;
    const found = sources.get(source);
    if (!found) {
      issue(at, `${who}: the film lists no such source: add it to "sources" or correct the name`);
      return;
    }
    if (seen.has(source)) {
      const both = ref.voice && source === "voice";
      const why = both
        ? 'has a "voice" slice and a "plays" entry: keep one'
        : 'is listed twice in "plays": join its segments into one entry';
      issue(at, `${who}: ${why}`);
    }
    seen.add(source);
    if (found.kind === "recording" && found.take === undefined) {
      const why =
        'has no take, so it cannot be placed: record it, then name it in the source\'s "take"';
      issue(at, `${who}: ${why}`);
    }
    segments.forEach((segment, k) => {
      const { from, to, rate } = segment;
      const where = `${at}/segments/${k}`;
      if (to <= from) {
        const why = `ends at ${seconds(to)}, not after its start at ${seconds(from)}`;
        issue(where, `${who}: segment ${k} ${why}: give it a later "to"`);
      }
      if (found.kind === "voice" && rate !== undefined && rate !== 1) {
        issue(where, `${who}: segment ${k}: a voice plays at rate 1 only: take out "rate"`);
      }
      const { past, late } = pieceFaults(segment, lengthOf(source), ref.dur);
      if (past) issue(where, `${who}: segment ${k} ${past}: lower "to"`);
      if (late) issue(where, `${who}: segment ${k} ${late}: lower its "at" or lengthen the beat`);
    });
    // In the order they are placed, one overlaps when it starts before the furthest end so far.
    let reach = 0;
    let by = 0;
    const placed = segments.map((s, k) => ({ s, k })).sort((a, b) => a.s.at - b.s.at);
    for (const { s, k } of placed) {
      if (s.to <= s.from) continue;
      if (s.at < reach - GRACE) {
        const why = `starts at ${seconds(s.at)}, before segment ${by} ends at ${seconds(reach)}`;
        issue(`${at}/segments/${k}`, `${who}: segment ${k} ${why}: move its "at" or cut one short`);
      }
      if (segmentEnd(s) > reach) {
        reach = segmentEnd(s);
        by = k;
      }
    }
  });
  return issues;
}

/** A cue's time for a format the film does not declare would never be used. */
function undeclaredFormats(file: string, beat: Beat, declared: readonly FormatId[]): Issue[] {
  const issues: Issue[] = [];
  for (const [name, t] of Object.entries(beat.cues)) {
    if (Array.isArray(t)) continue;
    for (const f of Object.keys(t.formats ?? {})) {
      if (declared.includes(f as FormatId)) continue;
      issues.push({
        rule: "undeclared-format",
        file,
        path: jsonPointer(["cues", name, "formats", f]),
        message: `cue "${shortName(name)}" has a time for format ${f}, which the film does not declare`,
      });
    }
  }
  (beat.glanceAreas ?? []).forEach(({ box }, i) => {
    for (const f of Object.keys(box) as FormatId[]) {
      if (declared.includes(f)) continue;
      issues.push({
        rule: "undeclared-format",
        file,
        path: jsonPointer(["glanceAreas", i, "box", f]),
        message: `an area has a box for format ${f}, which the film does not declare`,
      });
    }
  });
  return issues;
}

/**
 * Every cue time a beat references, with the path to it: triggers, cues with their times in the
 * declared formats, sfx and text. A path is made a pointer only for an issue that is listed.
 */
function cueTimes(beat: Beat, declared: readonly FormatId[]): [PropertyKey[], CueTime][] {
  const out: [PropertyKey[], CueTime][] = [];
  for (const [name, t] of Object.entries(beat.triggers)) out.push([["triggers", name], t]);
  for (const [name, t] of Object.entries(beat.cues)) {
    if (Array.isArray(t)) {
      for (const [i, x] of t.entries()) out.push([["cues", name, i], x]);
      continue;
    }
    out.push([["cues", name], t]);
    for (const [f, x] of Object.entries(t.formats ?? {})) {
      if (declared.includes(f as FormatId)) out.push([["cues", name, "formats", f], x]);
    }
  }
  for (const [i, s] of beat.sfx.entries()) out.push([["sfx", i, "at"], s.at]);
  for (const [i, x] of (beat.text ?? []).entries()) {
    out.push([["text", i, "on"], x.on], [["text", i, "off"], x.off]);
  }
  for (const [i, a] of (beat.glanceAreas ?? []).entries()) {
    if (a.from) out.push([["glanceAreas", i, "from"], a.from]);
    if (a.to) out.push([["glanceAreas", i, "to"], a.to]);
  }
  return out;
}

/** A beat's on-screen text is named by its key in `world.text`. */
function unknownText(file: string, beat: Beat, text: Film["world"]["text"]): Issue[] {
  return (beat.text ?? []).flatMap(({ id }, i) =>
    Object.hasOwn(text, id)
      ? []
      : [
          {
            rule: "unknown-text" as const,
            file,
            path: `/text/${i}/id`,
            message: `"${shortName(id)}" is not a key of world.text in film.json`,
          },
        ],
  );
}

/** Windows are half-open spans [from, to): touching windows do not overlap. */
function windowIssues(windows: readonly Window[]): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  windows.forEach((w, i) => {
    if (seen.has(w.id)) issues.push(dup(FILM, `/composition/windows/${i}/id`, "window", w.id));
    seen.add(w.id);
    if (w.to <= w.from) {
      issues.push({
        rule: "window-range",
        file: FILM,
        path: `/composition/windows/${i}`,
        message: `window "${shortName(w.id)}" ends at ${w.to}, not after its start at ${w.from}`,
      });
    }
  });
  // Sorted by start, a window overlaps when it starts before the furthest end seen so far.
  let reach: Window | undefined;
  const order = windows.map((w, i) => ({ w, i })).sort((a, b) => a.w.from - b.w.from);
  for (const { w, i } of order) {
    if (reach && w.from < reach.to) {
      issues.push({
        rule: "window-overlap",
        file: FILM,
        path: `/composition/windows/${i}`,
        message: `window "${shortName(w.id)}" starts at ${w.from}, inside window "${shortName(reach.id)}" (${reach.from}-${reach.to})`,
      });
    }
    if (!reach || w.to > reach.to) reach = w;
  }
  return issues;
}

/** An intended-black span covers frames only when it ends after it starts. */
function blackIssues(spans: readonly BlackSpan[]): Issue[] {
  return spans.flatMap((s, i) =>
    s.to > s.from
      ? []
      : [
          {
            rule: "black-range" as const,
            file: FILM,
            path: `/intendedBlack/${i}`,
            message: `intended black ends at ${s.to}, not after its start at ${s.from}`,
          },
        ],
  );
}

/**
 * An intended-still span ends after it starts and no later than the film (`end`, seconds), and
 * starts no earlier than the one before it ends: the spans are in film order and do not overlap.
 */
function stillIssues(spans: readonly StillSpan[], end: number): Issue[] {
  const issues: Issue[] = [];
  spans.forEach((s, i) => {
    const path = `/intendedStill/${i}`;
    if (s.to <= s.from) {
      const message = `intended still ends at ${s.to}, not after its start at ${s.from}`;
      issues.push({ rule: "still-range", file: FILM, path, message });
    } else if (s.to > end) {
      const message = `intended still ends at ${s.to}, after the film ends at ${end}`;
      issues.push({ rule: "still-range", file: FILM, path, message });
    }
    const before = spans[i - 1];
    if (before && s.from < before.to) {
      const message = `intended still starts at ${s.from}, before the one before it ends at ${before.to}`;
      issues.push({ rule: "still-order", file: FILM, path, message });
    }
  });
  return issues;
}

function dup(file: string, path: string, what: string, id: string): Issue {
  return {
    rule: "duplicate-id",
    file,
    path,
    message: `${what} id "${shortName(id)}" is used twice`,
  };
}
