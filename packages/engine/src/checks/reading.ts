/**
 * Reading time: each text a beat plan names stays up at least `words / READING_WORDS_PER_SECOND +
 * READING_MARGIN_SECONDS`, in every language `world.text` gives it. It reads the plan only, so it
 * runs on a grey film, and it cannot see what a page shows. A text that is seen and not read says
 * why in its `glance`: it is listed with its time and the time reading would need, and never fails.
 *
 * A word is what stands between spaces and holds a letter or a digit. Showings of one id that touch
 * or overlap, over a beat change too, are one showing.
 */
import type { Beat, CueTime, FormatId } from "@framevise/spec";
import { beatFile, buildCues, toFrame } from "../cues/index.ts";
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
const SOURCE = "lab round 9, saas-promo/tools/readtime.py";

/** Scripts written without spaces, where counting words says nothing. */
const SPACELESS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** One text up from one frame to another, and the beats that name it. */
interface Showing {
  id: string;
  from: number;
  to: number;
  beats: string[];
  /** The reasons it is not meant to be read; absent when any entry of it is to be read. */
  glance: string[] | undefined;
}

/** The most unlisted `world.text` keys a report names. */
const NAMED_KEYS = 5;

const words = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const quoted = (text: string) => JSON.stringify(text.length > 60 ? `${text.slice(0, 59)}…` : text);
const named = ({ beats }: Pick<Showing, "beats">) =>
  beats.length > 1 ? `beats ${beats.join(" and ")}` : `beat ${beats[0]}`;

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

/** The findings on one showing: one per language. */
function judge(folder: FilmFolder, show: Showing, format: FormatId): Finding[] {
  const { text } = folder.film.world;
  const langs = Object.entries(Object.hasOwn(text, show.id) ? (text[show.id] ?? {}) : {});
  const up = (show.to - show.from) / folder.film.fps;
  const when = `is up ${up.toFixed(2)} s from ${(show.from / folder.film.fps).toFixed(2)} s`;
  const reason = show.glance && [...new Set(show.glance)].join("; ");
  const finding = (ok: boolean | null, lang: string | undefined, message: string): Finding => ({
    ok,
    format,
    subject: `${show.beats[0]} ${show.id}${lang ? ` (${lang})` : ""}`,
    message: `${named(show)}: ${message}`,
  });
  const glanced = (lang: string, what: string, need: string): Finding => ({
    ...finding(true, lang, `${what} ${when}; ${need}; seen, not read: ${reason}`),
    note: `not meant to be read: ${reason}`,
  });
  if (langs.length === 0) {
    const why = `text "${show.id}" has no words in any language: write them in world.text`;
    return [finding(null, undefined, why)];
  }
  return langs.map(([lang, value]) => {
    const what = `${quoted(value)} (${show.id}, ${lang})`;
    const n = words(value);
    if (reason && (SPACELESS.test(value) || n === 0)) {
      return glanced(lang, what, "the time reading would need cannot be told");
    }
    if (SPACELESS.test(value)) {
      const why =
        "is written without spaces and the lab has no reading speed for it: read it yourself";
      return finding(null, lang, `${what} ${why} at its speed in the film`);
    }
    if (n === 0) {
      const why = "has no word to read: leave it out of the beat's `text`, or write its words";
      return finding(null, lang, `${what} ${why}`);
    }
    const need = n / READING_WORDS_PER_SECOND + READING_MARGIN_SECONDS;
    const ok = show.to - show.from >= Math.ceil(need * folder.film.fps - 1e-6);
    const rule =
      `${n} word${n === 1 ? "" : "s"} at ${(1 / READING_WORDS_PER_SECOND).toFixed(1)} s each ` +
      `+ ${READING_MARGIN_SECONDS} s; ${SOURCE}`;
    if (reason) return glanced(lang, what, `reading would need ${need.toFixed(2)} s (${rule})`);
    const fix = ok ? "" : ": hold it longer, or say in its `glance` why it need not be read";
    return finding(ok, lang, `${what} ${when} and needs ${need.toFixed(2)} s (${rule})${fix}`);
  });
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
      "no beat names on-screen text: add `text` to its beat.json, each a world.text `id` " +
        "with `on` and `off`, to check it",
    );
  }

  const { table, issues } = textTimes({ ...folder, film });
  const times = new Map(
    table.cues.filter((c) => c.kind === "trigger").map((c) => [`${c.beat} ${c.name}`, c.frames]),
  );
  const end = toFrame(filmSeconds(film), film.fps);
  const inFilm = (frame: number) => Math.min(end, Math.max(0, frame));

  const listed = new Set(film.beats.flatMap((b) => (beats[b.id]?.text ?? []).map((t) => t.id)));
  const unlisted = Object.keys(film.world.text).filter((key) => !listed.has(key));
  const more = unlisted.length - NAMED_KEYS;
  const forgotten =
    `world.text keys no beat lists, so not checked: ` +
    unlisted.slice(0, NAMED_KEYS).map(quoted).join(", ") +
    (more > 0 ? ` and ${more} more` : "");

  const findings: Finding[] = [];
  for (const format of options.formats ?? (Object.keys(film.formats) as FormatId[])) {
    const showings: Showing[] = [];
    const before = findings.length;
    const passing = (message: string) => {
      findings.push({ ok: true, format, subject: film.id, message });
    };
    for (const ref of film.beats) {
      for (const [i, { id, glance }] of (beats[ref.id]?.text ?? []).entries()) {
        const at = (edge: "on" | "off") => times.get(`${ref.id} ${i} ${edge}`)?.[format];
        const [from, to] = [at("on"), at("off")];
        const subject = `${ref.id} ${id}`;
        if (from === undefined || to === undefined) {
          const edge = from === undefined ? "on" : "off";
          const path = `/triggers/${i} ${edge}`;
          const own = issues.find((x) => x.file === beatFile(ref) && x.path === path);
          const why =
            own?.message ?? issues.map((x) => `${x.file}${x.path}: ${x.message}`).join("; ");
          const message =
            `beat ${ref.id}: when text "${id}" ${edge === "on" ? "comes" : "goes"} cannot be ` +
            `told (${why}): fix its \`${edge}\`, or give it a time of its own, {"t": seconds}`;
          findings.push({ ok: null, format, subject, message });
        } else if (inFilm(to) <= inFilm(from)) {
          const message =
            `beat ${ref.id}: text "${id}" is never up: it goes at or before it comes, or comes ` +
            "after the film ends: fix its `on` and `off`";
          findings.push({ ok: false, format, subject, message });
        } else {
          const reasons = glance === undefined ? undefined : [glance];
          const span = { from: inFilm(from), to: inFilm(to) };
          showings.push({ id, ...span, beats: [ref.id], glance: reasons });
        }
      }
    }
    const joined: Showing[] = [];
    const latest = new Map<string, Showing>();
    for (const next of showings.sort((a, b) => a.from - b.from)) {
      const last = latest.get(next.id);
      if (last && next.from <= last.to) {
        last.to = Math.max(last.to, next.to);
        last.beats = [...new Set([...last.beats, ...next.beats])];
        last.glance = last.glance && next.glance && [...last.glance, ...next.glance];
      } else {
        latest.set(next.id, next);
        joined.push(next);
      }
    }
    const allGlance =
      findings.length === before && joined.length > 0 && joined.every((s) => s.glance);
    findings.push(...joined.flatMap((show) => judge(folder, show, format)));
    if (allGlance) passing("every text is marked `glance`: none had to be read");
    if (unlisted.length > 0) passing(forgotten);
  }
  return judged("reading-time", findings);
}
