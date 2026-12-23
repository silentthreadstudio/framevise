/**
 * Reading time: each text a beat plan names stays up at least `words / READING_WORDS_PER_SECOND +
 * READING_MARGIN_SECONDS`, in every language `world.text` gives it; `READING_TIGHT_SHARE` of that
 * passes and is called tight. It reads the plan only, so it runs on a grey film, and it cannot see
 * what a page shows. A text that is seen and not read says why in its `glance`: it is listed with
 * its time and the time reading would need, and never fails.
 *
 * A word is what stands between spaces, dashes or slashes and holds a letter or a digit. Showings
 * of one id that touch or overlap, over a beat change too, are one showing.
 *
 * A film may come from a stranger, so the report is bounded: the lines it lists per format, and
 * how much of the film's own words, ids and reasons a line repeats.
 */
import type { Beat, BeatRef, CueTime, FormatId } from "@framevise/spec";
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

/** Scripts written without spaces: two letters or more of them may be any number of words. */
const SPACELESS =
  /(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}][^\p{L}]*){2}/u;
/** The longest a word may be; past it, it is code or an address. */
const WORD_MAX = 20;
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

const clip = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const quoted = (text: string) => JSON.stringify(clip(text));
const some = (all: Iterable<string>, join: string) => {
  const list = [...all];
  const shown = list.slice(0, NAMED).join(join);
  return list.length > NAMED ? `${shown} and ${list.length - NAMED} more` : shown;
};
const named = (beats: Set<string>) =>
  `${beats.size > 1 ? "beats" : "beat"} ${some(beats, " and ")}`;

/**
 * A film's words may hold escape codes or marks that turn the text around: each is written as its
 * escape, so neither the text nor the JSON of a report carries one.
 */
const clean = (text: string) =>
  text.replace(
    /[\p{Cc}\p{Bidi_Control}\u200b\u2028\u2029]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

function read(lang: string, value: string): Words {
  const base = { lang, quoted: quoted(value), count: 0 };
  const words = value
    .replace(/(?<=[\p{L}\p{M}])[\p{Pd}/]+(?=\p{L})/gu, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
  const long = words.find((w) => [...w.replace(/^\p{P}+|\p{P}+$/gu, "")].length > WORD_MAX);
  let uncounted: string | undefined;
  if (words.some((w) => SPACELESS.test(w))) {
    uncounted = "is written without spaces, and there is no reading speed for that";
  } else if (long !== undefined) {
    uncounted = `holds ${quoted(long)}, too long to count as a word`;
  } else if (words.length === 0) uncounted = "has no word to read";
  return { ...base, count: words.length, ...(uncounted ? { uncounted } : {}) };
}

/** Each text's `on` and `off` resolved as the cue table resolves a trigger, so no second resolver. */
function textTimes({ film, beats, words }: FilmFolder & { film: { beats: unknown } }) {
  const timed: Record<string, Beat> = Object.fromEntries(
    Object.entries(beats).map(([id, beat]) => {
      const triggers: Record<string, CueTime> = Object.fromEntries(
        (beat.text ?? []).flatMap((t, i) => [
          [`${i} on`, t.on],
          [`${i} off`, t.off],
        ]),
      );
      return [id, { ...beat, triggers, sfx: [] }];
    }),
  );
  return buildCues({ film: film as Parameters<typeof buildCues>[0]["film"], beats: timed, words });
}

/**
 * Why a time could not be resolved: the issue on the time itself, else the one on the cues it
 * follows, and no other broken cue of the film.
 */
function causes(beats: Record<string, Beat>, refs: readonly BeatRef[], issues: CueIssue[]) {
  const at = new Map<string, string>();
  for (const x of issues) {
    const key = `${x.file} ${x.path.replace(/\/formats\/[^/]*$/, "")}`;
    if (!at.has(key)) at.set(key, x.message);
  }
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
      const [, id = "", name = ""] = /^beat:([^.]+)\.cue:(.+)$/.exec(mark) ?? [];
      const cues = Object.hasOwn(beats, id) ? beats[id]?.cues : undefined;
      const cue: Beat["cues"][string] | undefined =
        cues && Object.hasOwn(cues, name) ? cues[name] : undefined;
      if (cue === undefined || Array.isArray(cue)) break;
      const path = `/cues/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
      why = at.get(`${files.get(id)} ${path}`);
      if (why !== undefined) break;
      time = Object.values(cue.formats ?? {}).find((x) => "mark" in x) ?? cue;
    }
    for (const mark of seen) found.set(mark, why);
    return why;
  };
  return (file: string, path: string, time: CueTime): string => {
    const own = at.get(`${file} ${path}`);
    if (own !== undefined) return clip(own, 200);
    const why = follow(time) ?? issues[0]?.message ?? "it does not resolve";
    const follows = "mark" in time ? `it follows ${quoted(time.mark)}: ` : "";
    return follows + clip(why, 200);
  };
}

/** The line on one language of a showing. */
function judge(show: Showing, text: Words, fps: number, format: FormatId): Finding {
  const up = show.to - show.from;
  const when = `is up ${(up / fps).toFixed(2)} s from ${(show.from / fps).toFixed(2)} s`;
  const what = `${text.quoted} (${clip(show.id)}, ${text.lang})`;
  const reason = show.glance && some(show.glance, "; ");
  const line = (ok: boolean | null, message: string, note?: string): Finding => ({
    ok,
    format,
    subject: `${show.beats.values().next().value} ${clip(show.id)} (${text.lang})`,
    message: `${named(show.beats)}: ${what} ${message}`,
    ...(note ? { note } : {}),
  });
  const glanced = (need: string) =>
    line(true, `${when}; ${need}; seen, not read: ${reason}`, `not meant to be read: ${reason}`);
  const inPlan = `in ${show.file},`;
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
  // Each edge is rounded to a frame, so an exact hold may come out one frame short.
  const holds = (share: number) => up >= share * need * fps - 1 - 1e-6;
  if (holds(1)) return line(true, said);
  if (holds(READING_TIGHT_SHARE)) {
    const short = `up ${(up / fps).toFixed(2)} s of the ${need.toFixed(2)} s it needs`;
    return line(
      true,
      `${said}: tight, held for ${READING_TIGHT_SHARE} of it or more`,
      `tight: ${short}`,
    );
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
    judged("reading-time", [{ ok: null, subject: film.id, message }]);
  if (!("beats" in film)) return unjudged("the film has no beats");
  if (!film.beats.some((b) => beats[b.id]?.text?.length)) {
    return unjudged(
      "no beat names on-screen text: in its beat.json add `text`, each a key of `world.text` " +
        "as `id` with `on` and `off`, to check it",
    );
  }

  const { table, issues } = textTimes({ ...folder, film });
  const times = new Map(
    table.cues.filter((c) => c.kind === "trigger").map((c) => [`${c.beat} ${c.name}`, c.frames]),
  );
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
  for (const format of options.formats ?? (Object.keys(film.formats) as FormatId[])) {
    const lines: Finding[] = [];
    let dropped = 0;
    const whole = (ok: boolean | null, message: string) => {
      findings.push({ ok, format, subject: film.id, message });
    };
    const showings: Showing[] = [];
    for (const ref of film.beats) {
      const file = beatFile(ref);
      for (const [i, entry] of (beats[ref.id]?.text ?? []).entries()) {
        const { id, glance } = entry;
        const at = (edge: "on" | "off") => times.get(`${ref.id} ${i} ${edge}`)?.[format];
        const [from, to] = [at("on"), at("off")];
        const line = (ok: boolean | null, message: string) => {
          if (lines.length >= LINES_MAX) dropped++;
          else {
            const subject = `${ref.id} ${clip(id)}`;
            lines.push({ ok, format, subject, message: `beat ${ref.id}: ${message}` });
          }
        };
        if (from === undefined || to === undefined) {
          const edge = from === undefined ? "on" : "off";
          const cause = why(file, `/triggers/${i} ${edge}`, entry[edge]);
          line(
            null,
            `when text ${quoted(id)} ${edge === "on" ? "comes" : "goes"} cannot be told ` +
              `(${cause}): in ${file}, fix its \`${edge}\`, or give it seconds, like {"t": 2}`,
          );
        } else if (inFilm(to) <= inFilm(from)) {
          line(
            false,
            `text ${quoted(id)} is never up: in ${file}, make \`off\` later than \`on\`, ` +
              "both before the film ends",
          );
        } else {
          const reasons = glance === undefined ? undefined : new Set([clip(glance, 300)]);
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
    for (const show of joined) {
      const texts = wordsOf(show.id);
      const room = Math.max(0, LINES_MAX - lines.length);
      dropped += Math.max(0, texts.length - room);
      for (const text of texts.slice(0, room)) lines.push(judge(show, text, film.fps, format));
      if (texts.length === 0) {
        const message =
          `${named(show.beats)}: text ${quoted(show.id)} has no words: ` +
          "write them in film.json under `world.text`";
        lines.push({ ok: null, format, subject: clip(show.id), message });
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
