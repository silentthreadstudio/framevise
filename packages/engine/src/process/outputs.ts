/**
 * What a submitted step's outputs lack: each path the stage expects, the files that have a spec
 * schema (`film.json`, `concept.json`), and for a new film's paths, the user's words before research,
 * the fact check on the script, an option for each look of the style frames, the name of the picked
 * one in the stylesheet and, where the grey film is shown, beats that can be joined. On the script
 * step, a voice's take is held to the bytes and the words its manifest row records, and what it says
 * to `script.md`, so that no number is spoken that the fact check did not see.
 */
import { createHash } from "node:crypto";
import { readdirSync, readlinkSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  ASSET_MAX_BYTES,
  Beat,
  type BeatRef,
  Concept,
  ConceptMaterial,
  CRITIC_QUESTIONS,
  CRITIC_WHY_MAX,
  Fact,
  Film,
  filmSources,
  GateDecisions,
  type GateOption,
  type Miss,
  Slug,
  StyleframePlan,
  type Submission,
  TextLine,
  VISIBLE,
  VOICE_LINES_FILE,
  VOICE_LINES_MAX_BYTES,
  VoiceLines,
  validateFilm,
} from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { ANIMATIC, DRAWS, TEXT_MAX_BYTES } from "../film/fingerprint.ts";
import { readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import { ASSEMBLE_KIND } from "../jobs/assemble.ts";
import { usedKeys, VOICE_TOOL } from "../jobs/local-voice.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { checkFacts } from "../research/index.ts";
import { REFERENCES, SKETCHES } from "./inputs.ts";
import { RefusalError } from "./refusal.ts";
import { absence, readJson } from "./sketches.ts";

/** Where a film whose look is picked keeps each look, `looks/<look>/`. */
export const LOOKS = "looks/";

type ConceptIssues = NonNullable<ReturnType<typeof Concept.safeParse>["error"]>["issues"];

export function checkOutputs(dir: string, stage: Submission): Miss[] {
  // The script step also asks for the files of each source the film lists.
  const sources = stage.id === "script" ? sourceFiles(dir) : { paths: [], misses: [] };
  // What framevise makes is judged video by video (`api/submitted.ts`), which names the command
  // for each; and the beats of a grey film are told beat by beat what to write.
  const assembles = stage.allowedJobs.includes(ASSEMBLE_KIND);
  const rough = stage.expects.includes(`${ANIMATIC}/`);
  const toldLater = (path: string) =>
    (assembles && path.startsWith("film/")) || (path === "beats/" && (rough || keptElsewhere(dir)));
  const missing: Miss[] = [...new Set([...stage.expects, ...sources.paths])].flatMap((path) => {
    const why = path === SKETCHES || toldLater(path) ? undefined : absence(dir, path);
    if (path === REFERENCES && why === "is missing") return [];
    return why ? [{ path, message: `${path} ${why}` }] : [];
  });
  missing.push(...sources.misses);
  if (rough && sources.misses.length === 0) missing.push(...beatMisses(dir, stage.id));
  // A check that reads an output waits until every output is there.
  if (missing.length > 0) return missing;

  const misses: Miss[] = [];
  if (stage.id === "script") misses.push(...voiceMisses(dir, stage.expects.includes("script.md")));
  if (stage.expects.includes("film.json")) misses.push(...filmMisses(dir));
  if (stage.expects.includes("concept.json"))
    misses.push(...conceptMisses(dir, stage.gate ? (stage.options ?? []) : undefined));
  if (stage.expects.includes("styleframes/")) misses.push(...lookMisses(dir, stage));
  if (wearsPick(dir, stage)) misses.push(...pickMisses(dir, stage.id));
  // Only a new film's graph has these paths; an imported film keeps its own.
  if (stage.expects.includes("research/measurements/")) misses.push(...ideaMisses(dir));
  if (stage.expects.includes("script.md")) {
    misses.push(...checkFacts(dir).map(({ file, message }) => ({ path: file, message })));
  }
  return misses;
}

/** Whether every beat `film.json` lists has its folder where it says, one outside `beats/` too. */
function keptElsewhere(dir: string): boolean {
  const read = readJson(dir, "film.json");
  const film = "miss" in read ? undefined : Film.safeParse(read.value).data;
  if (!film || !("beats" in film)) return false;
  return film.beats.every((ref) => absence(dir, `${ref.dir.replace(/\/$/, "")}/`) === undefined);
}

/**
 * The files each listed source brings: a voice's words, a recording's tape and each one's take. The misses say
 * what keeps them from being known.
 */
function sourceFiles(dir: string): { paths: string[]; misses: Miss[] } {
  const paths: string[] = [];
  const misses = filmMisses(dir);
  if (misses.length > 0) return { paths, misses };
  for (const source of filmSources(Film.parse(readFilmJson(dir, "film.json")))) {
    paths.push(source.kind === "recording" ? source.tape : source.words);
    if (source.take === undefined) continue;
    try {
      const take = readManifest(dir).find((row) => row.id === source.take);
      if (take) paths.push(...take.files.map((file) => file.path));
      else {
        const message = `${MANIFEST} has no asset "${source.take}", the take of source ${source.id}`;
        misses.push({ path: MANIFEST, message });
      }
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      misses.push({ path: MANIFEST, message: e.message });
    }
  }
  return { paths, misses };
}

/**
 * What is wrong with what the film's voices say: a file of a take that is not the one its row
 * records and, with `script`, a line of a take or of `voice/lines.json` that `script.md` does not
 * hold word for word. A film with no voice says nothing.
 */
function voiceMisses(dir: string, script: boolean): Miss[] {
  const parsed = Film.safeParse(readFilmJson(dir, "film.json"));
  const voices = parsed.success ? filmSources(parsed.data).filter((s) => s.kind === "voice") : [];
  if (voices.length === 0) return [];
  const again = "then run framevise submit script";
  const misses: Miss[] = [];
  const spoken = new Set<string>();
  /** The forms that were heard or will be, by word, with whether a take already holds them. */
  const forms: [word: string, form: string, taken: boolean][] = [];
  /** Only a form that one of its `lines` uses is heard. */
  const addForms = (lines: string[], given: unknown, taken: boolean) => {
    const strings = Object.entries(given ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    const used = usedKeys(lines, Object.fromEntries(strings));
    for (const [word, form] of strings) if (used.has(word)) forms.push([word, form, taken]);
  };
  try {
    const rows = readManifest(dir);
    for (const { take, words } of voices) {
      const row = rows.find((r) => r.id === take);
      for (const { path, sha256 } of row?.files ?? []) {
        const bytes = readFilmFile(dir, path, ASSET_MAX_BYTES);
        if (createHash("sha256").update(bytes).digest("hex") === sha256) continue;
        const message =
          `${path} is not the file ${MANIFEST} records for the take "${take}": put it back, or ` +
          `make a new take with framevise job run voice and name it in film.json; ${again}`;
        misses.push({ path, message });
      }
      if (row?.tool === VOICE_TOOL && !row.files.some((f) => f.path === words)) {
        const own = row.files.find((f) => f.path.endsWith(".json"))?.path;
        const message =
          `film.json names ${words} as the words of the take "${take}", whose words are ${own}: ` +
          `make that the source's "words"; ${again}`;
        misses.push({ path: "film.json", message });
      }
      const params = row?.params as { lines?: unknown; spoken?: unknown } | undefined;
      const lines = Array.isArray(params?.lines)
        ? params.lines.filter((line): line is string => typeof line === "string")
        : [];
      for (const line of lines) spoken.add(line);
      addForms(lines, params?.spoken, true);
    }
    if (!script) return misses;
    if (absence(dir, VOICE_LINES_FILE) !== "is missing") {
      const raw = readFilmJson(dir, VOICE_LINES_FILE, VOICE_LINES_MAX_BYTES);
      const found = VoiceLines.safeParse(raw);
      if (found.success) {
        for (const line of found.data.lines) spoken.add(line);
        addForms(found.data.lines, found.data.spoken, false);
      } else {
        const [issue] = found.error.issues;
        const at = issue?.path.join("/");
        const message = `${VOICE_LINES_FILE} ${at}: ${issue?.message}; ${again}`;
        misses.push({ path: VOICE_LINES_FILE, message });
      }
    }
    const text = readFilmFile(dir, "script.md").toString("utf8").normalize("NFC");
    for (const line of spoken) {
      const held = holds(text, line.normalize("NFC"));
      if (held === true) continue;
      const message =
        held === false
          ? `script.md does not hold this spoken line word for word: ${JSON.stringify(line)}; write ` +
            `it there as it is said, so that its numbers are checked, or speak what script.md says; ${again}`
          : `the spoken line ${JSON.stringify(line)} touches a number just before or after it in ` +
            `script.md, at ${JSON.stringify(held)}: a line may not start or stop inside an amount, so ` +
            `speak the whole of it, or part the two with a full stop in script.md; ${again}`;
      misses.push({ path: "script.md", message });
    }
    misses.push(...broughtNumbers(dir, forms, again));
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    misses.push({ message: `${e.message}; ${again}` });
  }
  return misses;
}

const NUMBER_WORD =
  "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dozen)s?(?!\\p{L})";
/** What makes one amount with the number before it. */
const SCALE =
  "(?:hundred|thousand|million|billion|trillion|dozen|dollar|euro|pound|cent)s?(?!\\p{L})|(?:percent|per cent|bn|mn|k|m|b|usd|eur|gbp)(?!\\p{L})";
/** A number, in digits or in words. */
const HOLDS_NUMBER = new RegExp(`\\p{N}|(?<!\\p{L})${NUMBER_WORD}`, "iu");
const ENDS_IN_AMOUNT = new RegExp(`(?:\\p{N}|\\p{Sc}|%|(?<!\\p{L})${NUMBER_WORD})$`, "iu");
const STARTS_IN_AMOUNT = new RegExp(`^(?:\\p{N}|${NUMBER_WORD}|${SCALE})`, "iu");
const DASH = "[\\p{Pd}−]";
const GAP = "[^\\S\\n]";
/** After a line: a range, a sign, a scale word or more digits that go on with its number. */
const CARRIES_ON = new RegExp(
  `^(?:${GAP}*(?:${DASH}${GAP}*|(?:to|or)${GAP}+)\\p{Sc}?(?:\\p{N}|${NUMBER_WORD}|${SCALE})` +
    `|\\s*(?:\\p{Sc}|%|${NUMBER_WORD}|${SCALE})|${GAP}+\\p{N})`,
  "iu",
);
/** Before a line: a sign, or a number that its first word goes on from. */
const CUT_BEFORE = new RegExp(
  `(?:(?:\\p{Sc}|(?<!\\p{L})(?:usd|eur|gbp))\\s*` +
    `|(?:\\p{N}|(?<!\\p{L})${NUMBER_WORD})[\\p{Sc}%]?(?:${GAP}*${DASH}${GAP}*|${GAP}+(?:(?:to|or)${GAP}+)?)\\p{Sc}?)$`,
  "iu",
);

/** How much of the text on each side of a line is read to tell whether it cuts an amount. */
const NEAR = 64;

/**
 * Whether `text` holds `line` word for word, whatever the space between the words: not as a part
 * of a longer word, number or amount, as "5 percent" is of "1.5 percent" and "$5" of "$5 million".
 * Where each place it stands at cuts an amount, the text around the first.
 */
function holds(text: string, line: string): boolean | string {
  const words = line.trim().split(/\s+/);
  const body = words.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("\\s+");
  const before = "(?<![\\p{L}\\p{N}$£€]|\\p{N}[.,:/]|[-−]\\b)";
  const after = "(?![\\p{L}\\p{N}%]|[.,:/]\\p{N})";
  const pattern = new RegExp(`${before}${body}${after}`, "gu");
  // One space for each run of them, so that a sign or a number is never out of reach.
  const near = text.replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "));
  const starts = STARTS_IN_AMOUNT.test(line.trim());
  const ends = ENDS_IN_AMOUNT.test(line.trim());
  let touched: string | undefined;
  for (let match = pattern.exec(near); match; match = pattern.exec(near)) {
    const end = match.index + match[0].length;
    const cut =
      (starts && CUT_BEFORE.test(near.slice(Math.max(0, match.index - NEAR), match.index))) ||
      (ends && CARRIES_ON.test(near.slice(end, end + NEAR)));
    if (!cut) return true;
    touched ??= near.slice(Math.max(0, match.index - 24), end + 24);
    // One code point on: from inside a surrogate pair the search would find this match again.
    pattern.lastIndex = match.index + ((near.codePointAt(match.index) ?? 0) > 0xffff ? 2 : 1);
  }
  return touched ?? false;
}

/**
 * The forms that say a number where the word they stand for holds none, which the fact check never
 * reads: each needs a fact of its own, whose claim is that word.
 */
function broughtNumbers(
  dir: string,
  forms: [word: string, form: string, taken: boolean][],
  again: string,
): Miss[] {
  const number = (text: string) => HOLDS_NUMBER.test(text.normalize("NFKC"));
  const bringing = forms.filter(([word, form]) => number(form) && !number(word));
  if (bringing.length === 0) return [];
  const bare = (text: string) =>
    text
      .normalize("NFC")
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      .replace(/\s+/g, " ");
  const facts =
    absence(dir, "research/facts.json") === "is missing"
      ? []
      : readFilmJson(dir, "research/facts.json");
  const covered = new Set(
    (Array.isArray(facts) ? facts : []).flatMap((entry) => {
      const fact = Fact.safeParse(entry).data;
      const backed = fact?.where === "script.md" && (fact.source || fact.notAClaim);
      return backed ? [bare(fact.claim)] : [];
    }),
  );
  const misses = new Map<string, Miss>();
  for (const [word, form, taken] of bringing) {
    if (covered.has(bare(word))) continue;
    const message =
      `${taken ? "the take" : VOICE_LINES_FILE} says ${JSON.stringify(word)} as ${JSON.stringify(form)}, ` +
      "a number that script.md does not show and no fact check reads: write the number in script.md, " +
      `or give research/facts.json a fact whose claim is ${JSON.stringify(word)}, with its source, or a "notAClaim" reason where it states none, as a name does` +
      `${taken ? ", or make a new take without that form" : ""}; ${again}`;
    misses.set(JSON.stringify([word, form]), { path: VOICE_LINES_FILE, message });
  }
  return [...misses.values()];
}

/**
 * What keeps the film from being joined into a grey film, each in words that say what to write: a
 * film still one composition, a beat without its files, one too short to hold a picture, or beats
 * that draw each other.
 */
function beatMisses(dir: string, step: string): Miss[] {
  const read = readJson(dir, "film.json");
  if ("miss" in read) return [read.miss];
  const parsed = Film.safeParse(read.value);
  if (!parsed.success) return filmMisses(dir);
  const film = parsed.data;
  const formats = Object.keys(film.formats);
  const then = `then run framevise submit ${step}`;
  const at = (beat: string) =>
    JSON.stringify(Object.fromEntries(formats.map((f) => [f, `${beat}/${f}.html`])));
  const beatJson = (id: string, folder: string) =>
    `{"id": "${id}", "triggers": {}, "cues": {}, "sfx": [], "roots": ${at(folder)}}`;
  if ("composition" in film) {
    const message =
      'film.json is still one composition, and a film is joined from beats: in place of "composition" ' +
      'write "beats": [{"id": "b1", "dur": 3, "dir": "beats/b1"}], one entry for each beat in film ' +
      "order with its length in seconds, and for each write beats/b1/beat.json as " +
      `${beatJson("b1", "beats/b1")} with a page at each of those paths; ${then}`;
    return [{ path: "film.json", message }];
  }
  const spans = beatSpans(film.beats, film.fps);
  const misses = film.beats.flatMap((ref, i): Miss[] => {
    const folder = ref.dir.replace(/\/$/, "");
    const file = `${folder}/beat.json`;
    const frames = Math.min(toFrame(ref.dur, film.fps), spans[i]?.count ?? 0);
    const short: Miss[] =
      frames > 1
        ? []
        : [
            {
              path: "film.json",
              message:
                `beat ${ref.id} is ${ref.dur} s, ${frames} frame${frames === 1 ? "" : "s"} at ` +
                `${film.fps} fps: a beat holds at least 2 frames, so in film.json make its "dur" ` +
                `${Math.ceil(2000 / film.fps) / 1000} or more, or take it out of "beats"; ${then}`,
            },
          ];
    if (absence(dir, file) !== undefined) {
      const message = `beat ${ref.id} has no ${file}: write it as ${beatJson(ref.id, folder)}, with a page at each of those paths; ${then}`;
      return [...short, { path: file, message }];
    }
    const json = readJson(dir, file);
    const beat = "miss" in json ? undefined : Beat.safeParse(json.value).data;
    const pages = Object.entries(beat?.roots ?? {}).flatMap(([format, page]) =>
      formats.includes(format) && absence(dir, page) !== undefined
        ? [
            {
              path: file,
              message: `beat ${ref.id} names ${page} for ${format}, which is not there: write that page; ${then}`,
            },
          ]
        : [],
    );
    return [...short, ...pages];
  });
  if (misses.length > 0) return misses;
  // Every other rule of the film, such as a root missing for a format.
  try {
    readFilm(dir);
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return (e.body.misses ?? [{ message: e.message }]).map(({ message }) => ({
      message: `${message}; fix it, ${then}`,
    }));
  }
  return mutualDraws(dir, film.beats, then);
}

/** The beats that draw each other's videos, directly or in a ring: none could ever be assembled. */
function mutualDraws(dir: string, beats: readonly BeatRef[], then: string): Miss[] {
  const draws = new Map(beats.map((ref) => [ref.id, drawnBeats(dir, ref, beats)]));
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    [...(draws.get(from) ?? [])].some((next) => {
      if (next === to) return true;
      if (seen.has(next)) return false;
      seen.add(next);
      return reaches(next, to, seen);
    });
  const ring = beats.map((b) => b.id).filter((id) => reaches(id, id));
  if (ring.length === 0) return [];
  const message =
    `beats ${ring.join(" and ")} draw each other's videos, so none of them can be assembled: ` +
    `take out one of those draws, such as its link into another beat's renders/; ${then}`;
  return [{ message }];
}

/**
 * The other beats whose renders a beat draws: by a link in its folder, or by a name written in one
 * of its pages and the files beside them, there yet or not.
 */
function drawnBeats(dir: string, own: BeatRef, beats: readonly BeatRef[]): Set<string> {
  const drawn = new Set<string>();
  const others = beats
    .filter((b) => b.id !== own.id)
    .map((b) => ({
      id: b.id,
      renders: join(dir, b.dir, "renders"),
      named: new RegExp(`(?<![\\w-])${basename(b.dir).replaceAll(".", "\\.")}/renders/`),
    }));
  const text = (path: string) => {
    try {
      if (!DRAWS.test(path) || statSync(join(dir, path)).size > TEXT_MAX_BYTES) return;
      const written = readFilmFile(dir, path).toString("utf8");
      for (const o of others) if (o.named.test(written)) drawn.add(o.id);
    } catch {
      // What cannot be read draws nothing here; a render refuses it by name.
    }
  };
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        const to = resolve(dirname(join(dir, path)), readlinkSync(join(dir, path)));
        for (const o of others) if (`${to}/`.startsWith(`${o.renders}/`)) drawn.add(o.id);
      } else if (entry.isDirectory()) {
        if (entry.name !== "renders") walk(path);
      } else text(path);
    }
  };
  walk(own.dir.replace(/\/$/, ""));
  const json = readJson(dir, `${own.dir.replace(/\/$/, "")}/beat.json`);
  if (!("miss" in json)) {
    for (const page of Object.values(Beat.safeParse(json.value).data?.roots ?? {})) text(page);
  }
  return drawn;
}

/** The film's own working files: notes about the film, not material it shows. */
const WORKING_FILES = [
  "idea.md",
  "concepts.md",
  "concept.json",
  "film.json",
  "research/subject.md",
  "research/references.md",
];

/** Why `path`, a file that is there, is not material: it is a working file, by any spelling. */
function ownFile(dir: string, path: string): string | undefined {
  const id = (name: string) => {
    const stat = statSync(join(dir, name), { throwIfNoEntry: false });
    return stat && `${stat.dev}:${stat.ino}`;
  };
  const found = id(path);
  return WORKING_FILES.some((name) => id(name) === found)
    ? "is the film's own working file, not material it will show"
    : undefined;
}

function filmMisses(dir: string): Miss[] {
  const read = readJson(dir, "film.json");
  if ("miss" in read) return [read.miss];
  return validateFilm({ film: read.value })
    .filter((issue) => issue.rule === "shape" || issue.rule === "source")
    .map((issue) => ({
      path: "film.json",
      message: `film.json ${issue.path || "/"}: ${issue.message}`,
    }));
}

/** Every option's faults at once: a shape error in one hides nothing about another. */
/** `offered` is undefined on a stage with no gate, which can offer nothing. */
function conceptMisses(dir: string, offered: readonly GateOption[] | undefined): Miss[] {
  const path = "concept.json";
  const read = readJson(dir, path);
  if ("miss" in read) return [read.miss];
  const parsed = Concept.safeParse(read.value);
  const misses = parsed.success ? [] : shapeMisses(path, read.value, parsed.error.issues);
  const options = valueAt(read.value, ["options"]);
  if (!Array.isArray(options)) return misses;
  options.forEach((option: unknown, i) => {
    const name = `${path} ${fieldName(read.value, ["options", i])}`;
    misses.push(
      ...feelingMisses(path, name, option),
      ...criticMisses(path, name, option),
      ...materialMisses(dir, path, name, option),
    );
  });
  return offered ? [...misses, ...offeredMisses(path, options, offered)] : misses;
}

const CRITIC_SHAPE =
  '{"by": "critic" or "author" (who judged), "failed": [] when it passed, else one ' +
  '{"question", "why"} for each question it failed}, where "question" is one of ' +
  `${CRITIC_QUESTIONS.join(", ")} and "why" is one line of at most ${CRITIC_WHY_MAX} characters`;

/**
 * A submitted option says what was said of it. The engine cannot prove that a critic ran: it only
 * makes the claim explicit.
 */
function criticMisses(path: string, name: string, option: unknown): Miss[] {
  if (typeof option !== "object" || option === null || valueAt(option, ["critic"]) !== undefined) {
    return [];
  }
  return [{ path, message: `${name}, field critic: is missing: add ${CRITIC_SHAPE}` }];
}

/** The schema takes an older option without a feeling; a submitted one says it. */
function feelingMisses(path: string, name: string, option: unknown): Miss[] {
  if (typeof option !== "object" || option === null || valueAt(option, ["feeling"]) !== undefined) {
    return [];
  }
  const message =
    `${name}, field feeling: is missing: add "feeling": one plain sentence, on one line, ` +
    "on what the viewer should feel";
  return [{ path, message }];
}

function materialMisses(dir: string, path: string, name: string, option: unknown): Miss[] {
  const list = valueAt(option, ["material"]);
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown, i) => {
    const material = ConceptMaterial.safeParse(item);
    if (!material.success || material.data.path === undefined) return [];
    const file = material.data.path;
    const why = absence(dir, file) ?? ownFile(dir, file);
    return why ? [{ path, message: `${name}, field material/${i}/path: ${file} ${why}` }] : [];
  });
}

/**
 * The gate offers the file's options one to one, each once and in its own sentence. The board shows
 * the critic's word by id beside the offered text, so an option left out, or offered as another,
 * would reach the owner unjudged.
 */
function offeredMisses(
  path: string,
  options: readonly unknown[],
  offered: readonly GateOption[],
): Miss[] {
  // An option with no id to read cannot be offered: the shape miss names it by its place.
  const file = new Map<string, string | undefined>();
  for (const option of options) {
    const id = Slug.safeParse(valueAt(option, ["id"]));
    if (id.success) file.set(id.data, TextLine.safeParse(valueAt(option, ["sentence"])).data);
  }
  const words = (text: string) => text.normalize("NFC").trim();
  const reworded = offered.filter(({ id, line }) => {
    const sentence = file.get(id);
    return sentence !== undefined && words(sentence) !== words(line);
  });
  const wrong = [
    ...offerFaults([...file.keys()], offered),
    ...named(
      "other words for",
      reworded.map(({ id }) => id),
    ),
  ];
  if (wrong.length === 0) return [];
  const flags = [...file].flatMap(([id, sentence]) =>
    sentence === undefined ? [] : [`--option '${`${id}=${sentence}`.replaceAll("'", "'\\''")}'`],
  );
  // The list comes last: whatever follows it is copied with it into the last sentence.
  const use = flags.length > 0 ? ` Offer: ${flags.join(" ")}` : "";
  const message =
    `--option: offer every option of ${path} once, by its id and sentence ` +
    `(${wrong.join("; ")}). If you take an option out of ${path}, name it to the owner with ` +
    `the reason: never drop one in silence.${use}`;
  return [{ path, message }];
}

const named = (what: string, which: string[]) =>
  which.length > 0 ? [`${what}: ${[...new Set(which)].join(", ")}`] : [];

/** How what is offered differs from the options a file holds, each of which is offered once. */
function offerFaults(held: readonly string[], offered: readonly GateOption[]): string[] {
  if (offered.length === 0 && held.length > 0) return ["none is offered"];
  const ids = offered.map(({ id }) => id);
  return [
    ...named(
      "left out",
      held.filter((id) => !ids.includes(id)),
    ),
    ...named(
      "offered twice",
      ids.filter((id, i) => ids.indexOf(id) !== i),
    ),
    ...named(
      "not in the file",
      ids.filter((id) => !held.includes(id)),
    ),
  ];
}

const STILLS_PLAN = "styleframes/plan.json";

/**
 * What keeps the user from picking a look: a plan that shows none, in a film whose look is picked
 * from its style frames, or looks that are not each offered once. A plan that cannot be read is
 * said by the check of the stills (`withStillMisses`), which reads it too.
 */
function lookMisses(dir: string, stage: Submission): Miss[] {
  const path = STILLS_PLAN;
  const read = readJson(dir, path);
  const plan = "miss" in read ? undefined : StyleframePlan.safeParse(read.value).data;
  if (!plan) return [];
  const looks = plan.moments.flatMap(({ look }) => look ?? []);
  if (looks.length === 0) {
    if (!stage.expects.includes(LOOKS)) return [];
    const message =
      `${path} shows no look to pick from: give it a row for each of 2 or 3 looks, ` +
      '{"id": <look>, "look": <look>, "beat", "t", "why"}, all of one beat and one t, then run ' +
      "framevise render styleframes";
    return [{ path, message }];
  }
  const wrong = offerFaults(looks, stage.options ?? []);
  if (wrong.length === 0) return [];
  const flags = looks.map((look) => `--option '${look}=<what it is>'`).join(" ");
  const message = `--option: offer every look of ${path} once, by its name (${wrong.join("; ")}). Offer: ${flags}`;
  return [{ path, message }];
}

/**
 * Whether the picked look is held to at this step: where it is written down, and at the motion test,
 * which is made in it. An earlier film wrote its look at a gate of its own before any was picked, so
 * the step has that gate, and by the motion test its decision is there.
 */
function wearsPick(dir: string, stage: Submission): boolean {
  if (stage.id === "beat") return absence(dir, "decisions/look.json") !== undefined;
  return stage.expects.includes("stylesheet.md") && !stage.gate;
}

/**
 * What says that the look written down is another than the user picked: a stylesheet whose first
 * line "The pick: <look>" names another, or that has none. The pick's name elsewhere in the text
 * says nothing: the look not taken is often told there. Nothing where no pick is recorded.
 */
function pickMisses(dir: string, step: string): Miss[] {
  const read = readJson(dir, "decisions/styleframes.json");
  const kept = "miss" in read ? undefined : GateDecisions.safeParse(read.value).data;
  const pick = kept?.decisions.findLast((d) => d.verdict === "approve")?.pick;
  if (pick === undefined) return [];
  const path = "stylesheet.md";
  const text = absence(dir, path) ? "" : readFilmFile(dir, path).toString("utf8");
  // As a line of a list and in bold too: `- **The pick:** ink, a wet line.`
  const named = /^[^\w\n]*the pick:[^\w\n]*(.*)/im.exec(text)?.[1];
  if (named !== undefined && new RegExp(`^${pick}(?![\\w-])`, "i").test(named)) return [];
  const message =
    `${path} does not name "${pick}", the look the user picked, in a line of its own: write that ` +
    `look down in it, with the first line "The pick: ${pick}", and copy ${LOOKS}${pick}/look/ into the scene's look/, ` +
    `then ${step === "beat" ? "render that scene again and " : ""}run framevise submit ${step}`;
  return [{ path, message }];
}

/** One miss per field, naming its option and the field; an unknown key is a field of its own. */
function shapeMisses(path: string, value: unknown, issues: ConceptIssues): Miss[] {
  const fields = new Map<string, Miss>();
  for (const issue of issues) {
    const unknown = issue.code === "unrecognized_keys";
    for (const at of unknown ? issue.keys.map((key) => [...issue.path, key]) : [issue.path]) {
      const name = fieldName(value, at);
      if (fields.has(name)) continue;
      const why = unknown
        ? "is not a field"
        : valueAt(value, at) === undefined
          ? "is missing"
          : issue.message;
      const shape = at[2] === "critic" ? `; write "critic": ${CRITIC_SHAPE}` : "";
      fields.set(name, { path, message: `${path} ${name}: ${why}${shape}` });
    }
  }
  return [...fields.values()];
}

/** `option <id>, field <f>`, or the option's position when it has no id to read. */
function fieldName(value: unknown, at: readonly PropertyKey[]): string {
  const [root, index, ...field] = at.map((key) => (typeof key === "number" ? key : String(key)));
  if (root !== "options" || typeof index !== "number") {
    return at.length > 0 ? `field ${at.map(String).join("/")}` : "/";
  }
  const id = TextLine.safeParse(valueAt(value, ["options", index, "id"]));
  const option = `option ${id.success ? id.data : `#${index + 1}`}`;
  return field.length > 0 ? `${option}, field ${field.join("/")}` : option;
}

function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (at, key) => (at as Record<PropertyKey, unknown> | null | undefined)?.[key],
    value,
  );
}

function ideaMisses(dir: string): Miss[] {
  const path = "idea.md";
  try {
    if (VISIBLE.test(readFilmFile(dir, path).toString("utf8"))) return [];
    return [{ path, message: `${path} is blank: put the user's own words in it` }];
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return [{ path, message: e.message }];
  }
}
