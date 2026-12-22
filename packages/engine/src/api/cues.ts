/**
 * `framevise cues build`: the route that writes `cues.json`, the cue table the film's files give.
 * No step limits it and it starts no job. The film is untrusted: its beat files and words are held
 * to a size before they are read, and a table larger than a check reads is not written. The table
 * goes to a new file renamed over the old one, so a refusal leaves the old one whole and no other
 * name of it is written to.
 */
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CuesBuildResponse, Film, voiceSource } from "@framevise/spec";
import { CUES_MAX_BYTES } from "../checks/run.ts";
import { buildCues } from "../cues/index.ts";
import { codeOf, filmPath } from "../film/confine.ts";
import { readFilm, readFilmJson } from "../film/read.ts";
import { RefusalError } from "../process/index.ts";

const CUES = "cues.json";
/** The most the beat files and the words may hold together. The hash map's hold under 200 kB. */
const CUE_INPUT_MAX_BYTES = 4 * 2 ** 20;

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const AGAIN = "then run framevise cues build again";

export function buildCueFile(dir: string): CuesBuildResponse {
  refuseLargeInputs(dir);
  const { film, beats, words, dir: root } = readFilm(dir);
  if (!("beats" in film)) {
    throw refuse(
      "the film is one composition, so it has no beats to build cues from: " +
        `list beats in film.json instead of composition, ${AGAIN}`,
    );
  }
  const { table, issues } = resolve({ film, beats, words });
  if (issues.length > 0) {
    throw new RefusalError({
      error: "validation",
      message: `the cues do not resolve, so ${CUES} was not written: fix each miss, ${AGAIN}`,
      misses: issues.map((i) => ({ message: `${i.file}${i.path} (${i.rule}): ${i.message}` })),
    });
  }
  const text = `${JSON.stringify(table, null, 2)}\n`;
  if (Buffer.byteLength(text) > CUES_MAX_BYTES) {
    throw refuse(
      `the cue table is larger than 4 MiB, the most a check reads: use fewer cues, ${AGAIN}`,
    );
  }
  replace(root, text);
  return {
    film: film.id,
    written: CUES,
    marks: Object.keys(table.marks).length,
    cues: table.cues.length,
  };
}

/** The resolver follows a chain of cue references by recursion, so a long enough one stops it. */
function resolve(input: Parameters<typeof buildCues>[0]): ReturnType<typeof buildCues> {
  try {
    return buildCues(input);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw refuse(
      `a chain of cues timed from one another is too long to follow: shorten it, ${AGAIN}`,
    );
  }
}

/**
 * Refuses, before they are read, beat files and words that together pass `CUE_INPUT_MAX_BYTES`;
 * a file named twice counts twice, as it is read twice. What is not a file of the film, or not
 * there, is left to the film reader, which refuses it by name.
 */
function refuseLargeInputs(dir: string): void {
  // The reader holds film.json itself to 1 MiB.
  const raw = readFilmJson(dir, "film.json") as { beats?: unknown } | null;
  const paths = (Array.isArray(raw?.beats) ? raw.beats : []).flatMap((ref) => {
    const beatDir = (ref as { dir?: unknown } | null)?.dir;
    return typeof beatDir === "string" ? [`${beatDir.replace(/\/?$/, "/")}beat.json`] : [];
  });
  const film = Film.safeParse(raw);
  const voice = film.success ? voiceSource(film.data) : undefined;
  if (voice) paths.push(voice.words);
  let total = 0;
  for (const path of paths) {
    try {
      total += statSync(join(dir, path)).size;
    } catch {
      continue;
    }
    if (total > CUE_INPUT_MAX_BYTES) {
      throw refuse(
        `${path} takes the beat files and words to more than 4 MiB, the most cues build reads: ` +
          `make them smaller, ${AGAIN}`,
      );
    }
  }
}

/** Writes `cues.json` through `filmPath`, which refuses a link, by a rename over the old file. */
function replace(dir: string, text: string): void {
  const temp = `.${CUES}.${randomUUID()}.tmp`;
  filmPath(dir, CUES);
  try {
    writeFileSync(filmPath(dir, temp), text, { flag: "wx" });
    renameSync(filmPath(dir, temp), filmPath(dir, CUES));
  } catch (e) {
    rmSync(filmPath(dir, temp), { force: true });
    if (e instanceof RefusalError) throw e;
    throw refuse(
      `${CUES} cannot be written (${String(codeOf(e))}): make the film folder writable, and ` +
        `remove a folder at ${CUES}, ${AGAIN}`,
    );
  }
}
