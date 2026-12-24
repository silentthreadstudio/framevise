/**
 * Reading time: each text a beat plan names stays up at least `words / READING_WORDS_PER_SECOND +
 * READING_MARGIN_SECONDS`, in every language `world.text` gives it; `READING_TIGHT_SHARE` of that
 * passes and is called tight. Holds are compared in whole frames. It reads the plan only, so it runs on a grey film, and it cannot see
 * what a page shows. A text that is seen and not read says why in its `glance`: it is listed with
 * its time and the time reading would need, and never fails.
 *
 * A word is what stands between spaces and holds a letter or a digit; dashes, slashes and
 * ellipses between letters or digits split words too. A long word of letters alone, as German
 * compounds are, counts one for each `LETTERS_PER_WORD` begun. Showings
 * of one id that touch or overlap, over a beat change too, are one showing.
 *
 * A film may come from a stranger. Its words are read in one walk, with no pattern that repeats,
 * and the report is bounded: the lines it lists per format, and every value of the film a line
 * repeats goes through `clip`.
 */
import {
  type Beat,
  type BeatFilm,
  type BeatRef,
  type CueTime,
  type FormatId,
  type GlanceArea,
  shortName,
} from "@framevise/spec";
import { causesOf } from "../cues/build.ts";
import { beatFile, buildCues, type CueIssue, toFrame } from "../cues/index.ts";
import type { FilmFolder } from "../film/read.ts";
import { filmSeconds } from "../media/mix.ts";
import type { CheckReport, Finding } from "./report.ts";
import { judged } from "./voice.ts";

/**
 * 0.3 s a word and 0.5 s to find the text: the lab's rule for its round 9 SaaS promo, which the
 * owner approved. It has one speed for every language, so each language is judged by its own words.
 */
export const READING_WORDS_PER_SECOND = 10 / 3;
export const READING_MARGIN_SECONDS = 0.5;
/**
 * The share of the needed time under which a text fails. Films the owner approved hold texts a
 * little under the rule, and none goes below 0.84 of it but for one text of the hash map.
 */
export const READING_TIGHT_SHARE = 0.8;
const SOURCE =
  "the rule of lab round 9's SaaS promo; signs do not count as words, and its 2 s for a closing " +
  "line is not applied";

/** Each pattern here tests one character: none repeats, so none can backtrack. */
const SPACE = /\s/u;
const SEPARATOR = /[\p{Pd}/….]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTER_OR_MARK = /[\p{L}\p{M}]/u;
const MARK = /\p{M}/u;
/** A character of a script written without spaces: two in a word may be any number of words. */
const SPACELESS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
/** Past this many characters a word of signs or digits is code or an address. */
const WORD_MAX = 20;
/** A longer word of letters counts as this many letters a word. */
const LETTERS_PER_WORD = 12;
/** The most of one word that is kept; past it the word is not judged. */
const WORD_CUT = 100;
/** The most lines a report lists for one format. */
const LINES_MAX = 2000;
/** The most unlisted `world.text` keys a report names. */
const NAMED_KEYS = 5;
/** The most beats or `glance` reasons one line names. */
const NAMED = 3;

/** One text up from one frame to another, and the beats that name it. */
interface Showing {
  id: string;
  from: number;
  to: number;
  beats: Set<string>;
  /** The beat.json whose `off` takes it down. */
  file: string;
  /** The reasons it is not meant to be read; absent when any entry of it is to be read. */
  glance: Set<string> | undefined;
}

/** A text in one language, as far as it can be told without its time. */
interface Words {
  lang: string;
  quoted: string;
  count: number;
  /** Why its words cannot be counted, and what to do. */
  uncounted?: string;
}

/** Every value of the film a line repeats goes through here: its start and end, when long. */
const clip = (text: string, max = 60) => shortName(text, max, max - 16);
const quoted = (text: string) => JSON.stringify(clip(text));
/** The first few of `all`, clipped, and how many more there are. */
const some = (all: ReadonlySet<string>, join: string, max: number) => {
  const shown: string[] = [];
  for (const one of all) {
    if (shown.length === NAMED) break;
    shown.push(clip(one, max));
  }
  const more = all.size - shown.length;
  return more > 0 ? `${shown.join(join)} and ${more} more` : shown.join(join);
};
const named = (beats: ReadonlySet<string>) =>
  `${beats.size > 1 ? "beats" : "beat"} ${some(beats, " and ", 60)}`;

/**
 * A film's words may hold escape codes or marks that turn the text around: each is written as its
 * escape, so neither the text nor the JSON of a report carries one.
 */
const clean = (text: string) =>
  text.replace(
    /[\p{Cc}\p{Bidi_Control}\u200b\u2028\u2029]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** One word as it is read: its first characters, and whether it holds anything to read. */
interface Token {
  chars: string[];
  cut: boolean;
  said: boolean;
}

/** The words of a text, in one walk over its characters. */
function* tokens(value: string): Generator<Token> {
  let word: Token = { chars: [], cut: false, said: false };
  /** Separators not yet given to the word: they split it when a letter or digit follows. */
  let run: string[] = [];
  let splits = false;
  let last = "";
  const add = (c: string) => {
    if (word.chars.length < WORD_CUT) word.chars.push(c);
    else word.cut = true;
    word.said ||= LETTER_OR_DIGIT.test(c);
    last = c;
  };
  const end = function* () {
    for (const c of run) add(c);
    if (word.said) yield word;
    word = { chars: [], cut: false, said: false };
    run = [];
    splits = false;
    last = "";
  };
  for (const c of value) {
    if (SPACE.test(c)) yield* end();
    else if (SEPARATOR.test(c)) {
      // One full stop joins a name; two of them, a dash, a slash or an ellipsis do not.
      splits ||= c !== "." || run.length > 0;
      if (run.length <= WORD_CUT) run.push(c);
    } else {
      const between = splits && (LETTER_OR_DIGIT.test(last) || MARK.test(last));
      if (between && LETTER_OR_DIGIT.test(c)) {
        run = [];
        yield* end();
      }
      for (const held of run) add(held);
      run = [];
      splits = false;
      add(c);
    }
  }
  yield* end();
}

/** What one word counts for, or why it cannot be counted. */
function counted({ chars, cut }: Token): number | { spaceless: true } | { long: string } {
  let spaceless = 0;
  for (const c of chars) if (SPACELESS.test(c) && LETTER_OR_DIGIT.test(c)) spaceless++;
  if (spaceless > 1) return { spaceless: true };
  // The signs at either end are no part of its length.
  let from = 0;
  let to = chars.length;
  while (from < to && !LETTER_OR_DIGIT.test(chars[from] as string)) from++;
  while (to > from && !LETTER_OR_DIGIT.test(chars[to - 1] as string)) {
    if (MARK.test(chars[to - 1] as string)) break;
    to--;
  }
  if (!cut && to - from <= WORD_MAX) return 1;
  let letters = 0;
  for (let i = from; i < to; i++) {
    const c = chars[i] as string;
    if (!LETTER_OR_MARK.test(c)) return { long: chars.join("") };
    if (!MARK.test(c)) letters++;
  }
  return cut ? { long: chars.join("") } : Math.ceil(letters / LETTERS_PER_WORD);
}

function read(lang: string, value: string): Words {
  const base = { lang: clip(lang), quoted: quoted(value) };
  let count = 0;
  let long: string | undefined;
  for (const token of tokens(value)) {
    const n = counted(token);
    if (typeof n === "number") count += n;
    else if ("long" in n) long ??= n.long;
    else {
      const uncounted = "is written without spaces, and there is no reading speed for that";
      return { ...base, count, uncounted };
    }
  }
  if (long !== undefined) {
    return { ...base, count, uncounted: `holds ${quoted(long)}, too long to count as a word` };
  }
  return count > 0 ? { ...base, count } : { ...base, count, uncounted: "has no word to read" };
}

/** A beat's own times, each under the name it is read back by. */
type Named = (beat: Beat) => [string, CueTime][];

const textEdges: Named = (beat) =>
  (beat.text ?? []).flatMap((t, i): [string, CueTime][] => [
    [`${i} on`, t.on],
    [`${i} off`, t.off],
  ]);

const areaEdges: Named = (beat) =>
  (beat.glanceAreas ?? []).flatMap((a, i): [string, CueTime][] => [
    [`${i} from`, a.from ?? { t: 0 }],
    ...(a.to ? [[`${i} to`, a.to] as [string, CueTime]] : []),
  ]);

/** Times resolved as the cue table resolves a trigger, so no second resolver. */
function timesOf(folder: FilmFolder & { film: { beats: unknown } }, named: Named) {
  const { film, beats, words, takes } = folder;
  const timed: Record<string, Beat> = Object.fromEntries(
    Object.entries(beats).map(([id, beat]) => {
      return [id, { ...beat, triggers: Object.fromEntries(named(beat)), sfx: [] }];
    }),
  );
  const cut = film as Parameters<typeof buildCues>[0]["film"];
  return buildCues({ film: cut, beats: timed, words, takes });
}

/** A `glanceAreas` entry in one format, in film frames `[from, to)`. */
export interface PlacedArea {
  beat: string;
  /** Its position in the beat's `glanceAreas`. */
  index: number;
  from: number;
  to: number;
  box: NonNullable<GlanceArea["box"][FormatId]>;
  reason: string;
}

/** Past this share of the frame, or of the film's time, the areas are said aloud. */
export const AREA_WARN_SHARE = 0.5;

/** How much of a line the spans cover together. */
function covered(spans: readonly (readonly [number, number])[]): number {
  let total = 0;
  let reach = Number.NEGATIVE_INFINITY;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, reach));
    reach = Math.max(reach, to);
  }
  return total;
}

/** The share of a `w` by `h` frame the boxes cover together. */
function frameShare(boxes: readonly PlacedArea["box"][], w: number, h: number): number {
  const held = boxes.map((b) => ({
    x0: Math.min(w, b.x),
    x1: Math.min(w, b.x + b.w),
    y0: Math.min(h, b.y),
    y1: Math.min(h, b.y + b.h),
  }));
  const cuts = [...new Set(held.flatMap((b) => [b.x0, b.x1]))].sort((a, b) => a - b);
  let area = 0;
  for (const [i, x] of cuts.slice(1).entries()) {
    const left = cuts[i] as number;
    const over = held.filter((b) => b.x0 <= left && b.x1 >= x);
    area += (x - left) * covered(over.map((b) => [b.y0, b.y1]));
  }
  return area / (w * h);
}

/** One warning for areas that leave much of the frame, or of the film, out of the rule. */
function wide(film: BeatFilm, format: FormatId, areas: readonly PlacedArea[]): Finding[] {
  const spec = film.formats[format];
  if (!spec || areas.length === 0) return [];
  const said: string[] = [];
  let most = { share: 0, at: 0 };
  // What is covered at once only grows where an area starts.
  for (const { from } of areas) {
    const on = areas.filter((a) => a.from <= from && from < a.to);
    const share = frameShare(
      on.map((a) => a.box),
      spec.w,
      spec.h,
    );
    if (share > most.share) most = { share, at: from };
  }
  const percent = (share: number) => `${Math.floor(share * 100 + 1e-6)} %`;
  if (most.share > AREA_WARN_SHARE) {
    said.push(`${percent(most.share)} of the frame at ${(most.at / film.fps).toFixed(2)} s`);
  }
  const time = covered(areas.map((a) => [a.from, a.to])) / toFrame(filmSeconds(film), film.fps);
  if (time > AREA_WARN_SHARE) {
    const scenes = new Set(areas.map((a) => a.beat)).size;
    said.push(`${percent(time)} of the film's time (${scenes} of ${film.beats.length} scenes)`);
  }
  if (said.length === 0) return [];
  const message = `WARNING: glanceAreas leave ${said.join(" and ")} out of the text floor: mark only the drawn screens whose text nobody has to read`;
  return [{ ok: true, format, subject: clean(clip(film.id)), message, note: "much is left out" }];
}

/**
 * Where each area of the film's beats lies in one format. A time is its beat's, held to the beat.
 * `said` is what holds for the whole film: each area that is left out, its time untold or never
 * up, and one warning when the areas are wide.
 */
export function placedAreas(
  folder: FilmFolder,
  format: FormatId,
): { areas: PlacedArea[]; said: Finding[] } {
  const { film, beats } = folder;
  const areas: PlacedArea[] = [];
  const said: Finding[] = [];
  if (!("beats" in film) || !film.beats.some((b) => beats[b.id]?.glanceAreas?.length)) {
    return { areas, said };
  }
  const { table, issues } = timesOf({ ...folder, film }, areaEdges);
  const frames = new Map(
    table.cues.flatMap((c) =>
      c.kind === "trigger" ? [[`${c.beat}\0${c.name}`, c.frames[format]] as const] : [],
    ),
  );
  const why = causes(beats, film.beats, issues);
  let start = 0;
  for (const ref of film.beats) {
    const [first, end] = [toFrame(start, film.fps), toFrame(start + ref.dur, film.fps)];
    start += ref.dur;
    for (const [index, area] of (beats[ref.id]?.glanceAreas ?? []).entries()) {
      const box = area.box[format];
      if (!box) {
        const where = `in ${clip(beatFile(ref), 100)}, glanceAreas ${index}`;
        const add = `add \`box."${format}"\` with x, y, w and h in pixels of its frame`;
        said.push({
          ok: true,
          format,
          subject: clean(`${clip(ref.id)} glanceAreas ${index}`),
          message: clean(
            `${where} has no box for ${format}, so it leaves nothing out there: ${add}`,
          ),
          note: "no box for this format",
        });
        continue;
      }
      const at = (edge: "from" | "to") => frames.get(`${ref.id}\0${index} ${edge}`);
      const from = at("from");
      const to = area.to ? at("to") : end;
      const left = (ok: boolean | null, message: string) => {
        const subject = `${clip(ref.id)} glanceAreas ${index}`;
        const told = `in ${clip(beatFile(ref), 100)}, glanceAreas ${index} leaves nothing out: ${message}`;
        said.push({ ok, format, subject: clean(subject), message: clean(told) });
      };
      if (from === undefined || to === undefined) {
        const edge = from === undefined ? "from" : "to";
        const time = area[edge] ?? { t: 0 };
        const cause = why(beatFile(ref), `/triggers/${index} ${edge}`, time);
        left(null, `its \`${edge}\` cannot be told (${cause})`);
      } else if (Math.min(end, to) <= Math.max(first, from)) {
        left(false, "it is never up: make `to` later than `from`, both inside the beat");
      } else {
        const span = { from: Math.max(first, from), to: Math.min(end, to) };
        areas.push({ beat: ref.id, index, ...span, box, reason: area.glance });
      }
    }
  }
  said.push(...wide(film, format, areas));
  return { areas, said };
}

/**
 * Why a time could not be resolved: the issue on the time itself, else the one on the cues it
 * follows, and no other broken cue of the film.
 */
function causes(beats: Record<string, Beat>, refs: readonly BeatRef[], issues: CueIssue[]) {
  // By file, then path: a file's name may be long, and is looked up, never joined to.
  const at = causesOf(issues);
  const files = new Map(refs.map((r) => [r.id, beatFile(r)]));
  const found = new Map<string, string | undefined>();
  const follow = (first: CueTime): string | undefined => {
    const seen = new Set<string>();
    let time: CueTime | undefined = first;
    let why: string | undefined;
    while (time && "mark" in time && !seen.has(time.mark)) {
      const mark: string = time.mark;
      if (found.has(mark)) {
        why = found.get(mark);
        break;
      }
      seen.add(mark);
      const dot = mark.indexOf(".cue:");
      if (!mark.startsWith("beat:") || dot < 0) break;
      const [id, name] = [mark.slice(5, dot), mark.slice(dot + 5)];
      const cues = Object.hasOwn(beats, id) ? beats[id]?.cues : undefined;
      const cue: Beat["cues"][string] | undefined =
        cues && Object.hasOwn(cues, name) ? cues[name] : undefined;
      if (cue === undefined || Array.isArray(cue)) break;
      const path = `/cues/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
      why = at.get(files.get(id) ?? "")?.get(path);
      if (why !== undefined) break;
      time = Object.values(cue.formats ?? {}).find((x) => "mark" in x) ?? cue;
    }
    for (const mark of seen) found.set(mark, why);
    return why;
  };
  return (file: string, path: string, time: CueTime): string => {
    const own = at.get(file)?.get(path);
    if (own !== undefined) return clip(own, 200);
    const why = follow(time) ?? issues[0]?.message ?? "it does not resolve";
    const follows = "mark" in time ? `it follows ${quoted(time.mark)}: ` : "";
    return follows + clip(why, 200);
  };
}

/** Each id as a report names it: ids that print alike once clipped are numbered. */
function namesOf(ids: Iterable<string>): (id: string) => string {
  const alike = new Map<string, string[]>();
  for (const id of new Set(ids)) {
    const short = clip(id);
    const known = alike.get(short);
    if (known) known.push(id);
    else alike.set(short, [id]);
  }
  const numbered = new Map<string, string>();
  for (const [short, same] of alike) {
    if (same.length < 2) continue;
    for (const [i, id] of same.entries()) numbered.set(id, `${short} #${i + 1}`);
  }
  return (id) => numbered.get(id) ?? clip(id);
}

/** The line on one language of a showing, its text named `name`. */
function judge(show: Showing, name: string, text: Words, fps: number, format: FormatId): Finding {
  const up = show.to - show.from;
  const when = `is up ${(up / fps).toFixed(2)} s from ${(show.from / fps).toFixed(2)} s`;
  const what = `${text.quoted} (${name}, ${text.lang})`;
  const [first = ""] = show.beats;
  const reason = show.glance && some(show.glance, "; ", 300);
  const line = (ok: boolean | null, message: string, note?: string): Finding => ({
    ok,
    format,
    subject: `${clip(first)} ${name} (${text.lang})`,
    message: `${named(show.beats)}: ${what} ${message}`,
    ...(note ? { note } : {}),
  });
  const glanced = (need: string) =>
    line(true, `${when}; ${need}; seen, not read: ${reason}`, `not meant to be read: ${reason}`);
  const inPlan = `in ${clip(show.file, 100)},`;
  if (text.uncounted) {
    if (reason) return glanced("the time reading would need cannot be told");
    const todo = `${inPlan} say in \`glance\` why it need not be read, or judge its hold by eye`;
    return line(null, `${text.uncounted}: ${todo}`);
  }
  const need = text.count / READING_WORDS_PER_SECOND + READING_MARGIN_SECONDS;
  const rule =
    `${text.count} word${text.count === 1 ? "" : "s"} at ` +
    `${(1 / READING_WORDS_PER_SECOND).toFixed(1)} s each + ${READING_MARGIN_SECONDS} s; ${SOURCE}`;
  if (reason) return glanced(`reading would need ${need.toFixed(2)} s (${rule})`);
  const said = `${when} and needs ${need.toFixed(2)} s (${rule})`;
  // In whole frames: an exact hold lands on the frame under its time or the one over, never less.
  const holds = (share: number) => up >= Math.floor(share * need * fps + 1e-6);
  if (holds(1)) return line(true, said);
  if (holds(READING_TIGHT_SHARE)) {
    const short = `up ${(up / fps).toFixed(2)} s of the ${need.toFixed(2)} s it needs`;
    // Cut, not rounded: a share under the limit, let through by the frame's allowance, reads so.
    const share = (Math.floor((up / fps / need) * 100 + 1e-6) / 100).toFixed(2);
    const tight = line(true, `${said}: held for ${share} of it`, `tight: ${short}`);
    return { ...tight, message: `Tight: ${tight.message}` };
  }
  const todo = `${inPlan} move \`off\` later, or say in \`glance\` why it need not be read`;
  return line(false, `${said}: ${todo}`);
}

/** Every text the beats name, in each format (all the film's when `formats` is absent). */
export function checkReadingTime(
  folder: FilmFolder,
  options: { formats?: readonly FormatId[] } = {},
): CheckReport {
  const { film, beats } = folder;
  const unjudged = (message: string) =>
    judged("reading-time", [{ ok: null, subject: clean(clip(film.id)), message }]);
  if (!("beats" in film)) return unjudged("the film has no beats");
  if (!film.beats.some((b) => beats[b.id]?.text?.length)) {
    return unjudged(
      "no beat names on-screen text: in its beat.json add `text`, each a key of `world.text` " +
        "as `id` with `on` and `off`, to check it",
    );
  }

  const { table, issues } = timesOf({ ...folder, film }, textEdges);
  const times = new Map<string, Map<string, Partial<Record<FormatId, number>>>>();
  for (const c of table.cues) {
    if (c.kind !== "trigger") continue;
    const own = times.get(c.beat) ?? new Map<string, Partial<Record<FormatId, number>>>();
    times.set(c.beat, own.set(c.name, c.frames));
  }
  const why = causes(beats, film.beats, issues);
  const end = toFrame(filmSeconds(film), film.fps);
  const inFilm = (frame: number) => Math.min(end, Math.max(0, frame));

  const cache = new Map<string, Words[]>();
  /** A text's words per language, read once however often it is shown. */
  const wordsOf = (id: string) => {
    const text = Object.hasOwn(film.world.text, id) ? (film.world.text[id] ?? {}) : {};
    const known = cache.get(id) ?? Object.entries(text).map(([lang, v]) => read(lang, v));
    cache.set(id, known);
    return known;
  };

  const listed = new Set(film.beats.flatMap((b) => (beats[b.id]?.text ?? []).map((t) => t.id)));
  const unlisted = Object.keys(film.world.text).filter((key) => !listed.has(key));
  const more = unlisted.length - NAMED_KEYS;
  const forgotten =
    "words in film.json that no beat's `text` lists, so not checked: " +
    unlisted.slice(0, NAMED_KEYS).map(quoted).join(", ") +
    (more > 0 ? ` and ${more} more` : "");

  const findings: Finding[] = [];
  const name = namesOf([...listed, ...Object.keys(film.world.text)]);
  for (const format of options.formats ?? (Object.keys(film.formats) as FormatId[])) {
    const lines: Finding[] = [];
    let dropped = 0;
    const whole = (ok: boolean | null, message: string) => {
      findings.push({ ok, format, subject: clip(film.id), message });
    };
    const showings: Showing[] = [];
    /** Lists a line, while the format has room for one. */
    const list = (finding: () => Finding) => {
      if (lines.length >= LINES_MAX) dropped++;
      else lines.push(finding());
    };
    for (const ref of film.beats) {
      const file = beatFile(ref);
      const path = clip(file, 100);
      const beat = clip(ref.id);
      const own = times.get(ref.id);
      for (const [i, entry] of (beats[ref.id]?.text ?? []).entries()) {
        const { id, glance } = entry;
        const at = (edge: "on" | "off") => own?.get(`${i} ${edge}`)?.[format];
        const [from, to] = [at("on"), at("off")];
        const line = (ok: boolean | null, message: string) => {
          const subject = `${beat} ${clip(id)}`;
          list(() => ({ ok, format, subject, message: `beat ${beat}: ${message}` }));
        };
        if (from === undefined || to === undefined) {
          const edge = from === undefined ? "on" : "off";
          const cause = why(file, `/triggers/${i} ${edge}`, entry[edge]);
          line(
            null,
            `when text ${quoted(id)} ${edge === "on" ? "comes" : "goes"} cannot be told ` +
              `(${cause}): in ${path}, fix its \`${edge}\`, or give it seconds, like {"t": 2}`,
          );
        } else if (inFilm(to) <= inFilm(from)) {
          line(
            false,
            `text ${quoted(id)} is never up: in ${path}, make \`off\` later than \`on\`, ` +
              "both before the film ends",
          );
        } else {
          const reasons = glance === undefined ? undefined : new Set([glance]);
          const span = { from: inFilm(from), to: inFilm(to), file };
          showings.push({ id, ...span, beats: new Set([ref.id]), glance: reasons });
        }
      }
    }
    const joined: Showing[] = [];
    const latest = new Map<string, Showing>();
    for (const next of showings.sort((a, b) => a.from - b.from)) {
      const last = latest.get(next.id);
      if (!last || next.from > last.to) {
        latest.set(next.id, next);
        joined.push(next);
        continue;
      }
      if (next.to > last.to) {
        last.to = next.to;
        last.file = next.file;
      }
      for (const beat of next.beats) last.beats.add(beat);
      if (!next.glance) last.glance = undefined;
      else for (const reason of next.glance) last.glance?.add(reason);
    }
    const unread = lines.length === 0 && dropped === 0 && joined.every((s) => s.glance);
    let tight = 0;
    for (const show of joined) {
      const texts = wordsOf(show.id);
      const room = Math.max(0, LINES_MAX - lines.length);
      dropped += Math.max(0, texts.length - room);
      const judgedNow = texts
        .slice(0, room)
        .map((text) => judge(show, name(show.id), text, film.fps, format));
      for (const finding of judgedNow) lines.push(finding);
      if (judgedNow.some((f) => f.note?.startsWith("tight:"))) tight++;
      if (texts.length === 0) {
        list(() => ({
          ok: null,
          format,
          subject: name(show.id),
          message:
            `${named(show.beats)}: text ${quoted(show.id)} has no words: ` +
            "write them in film.json under `world.text`",
        }));
      }
    }
    findings.push(...lines);
    if (dropped > 0) {
      whole(
        null,
        `the report stops at ${LINES_MAX} lines a format: ${dropped} more are not listed or ` +
          "judged here: put right what is above, or list fewer texts",
      );
    }
    const glances = joined.filter((s) => s.glance).length;
    if (glances > 0) {
      const all = unread ? "every text is marked `glance`, so none had to be read: " : "";
      whole(true, `${all}${glances} ${glances === 1 ? "is" : "are"} marked as seen, not read`);
    }
    if (tight > 0) {
      const are = tight === 1 ? "is tight" : "are tight";
      whole(
        true,
        `${tight} ${are}: up for less than the time needed, within the share that passes`,
      );
    }
    if (unlisted.length > 0) whole(true, forgotten);
  }
  return judged(
    "reading-time",
    findings.map((f) => ({
      ...f,
      subject: clean(f.subject),
      message: clean(f.message),
      ...(f.note ? { note: clean(f.note) } : {}),
    })),
  );
}
