/**
 * `framevise cues build`: the route that writes `cues.json`, the cue table the film's files give.
 * No step limits it and it starts no job. The film is untrusted: its beat files and words are held
 * to a size before they are read, and its names to a length before it is validated, which repeats
 * them; and a table larger than a check reads is not written. The table
 * goes to a new file renamed over the old one, so a refusal leaves the old one whole and no other
 * name of it is written to.
 */
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CuesBuildResponse, Film, voiceSource } from "@framevise/spec";
import { CUES_MAX_BYTES } from "../checks/run.ts";
import { beatFile, buildCues, type CueIssue, longNames } from "../cues/index.ts";
import { codeOf, filmPath } from "../film/confine.ts";
import { readFilm, readFilmJson } from "../film/read.ts";
import { RefusalError } from "../process/index.ts";

const CUES = "cues.json";
/** The most the beat files and the words may hold together. The hash map's hold under 200 kB. */
const CUE_INPUT_MAX_BYTES = 4 * 2 ** 20;

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const AGAIN = "then run framevise cues build again";

export function buildCueFile(dir: string): CuesBuildResponse {
  const refs = screen(dir);
  const { film, beats, words, dir: root } = namingBeatFiles(refs, () => readFilm(dir));
  if (!("beats" in film)) {
    throw refuse(
      "the film is one composition, so it has no beats to build cues from: " +
        `list beats in film.json instead of composition, ${AGAIN}`,
    );
  }
  const { table, issues } = buildCues({ film, beats, words });
  if (issues.length > 0) throw unresolved(issues);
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

const unresolved = (issues: readonly CueIssue[]) =>
  new RefusalError({
    error: "validation",
    message: `the cues do not resolve, so ${CUES} was not written: fix each miss, ${AGAIN}`,
    misses: issues.map((i) => ({ message: `${i.file}${i.path} (${i.rule}): ${i.message}` })),
  });

/** A beat's entry in film.json, before the film is validated. */
interface Ref {
  id: string;
  dir: string;
}

/**
 * What is refused before the film is read whole: beat files and words that together pass
 * `CUE_INPUT_MAX_BYTES`, where a file named twice counts twice, as it is read twice, and names too
 * long to repeat. What is not a file of the film, not there or not JSON is left to the film reader,
 * which refuses it by name. Returns the beats film.json lists.
 */
function screen(dir: string): Ref[] {
  // The reader holds film.json itself to 1 MiB.
  const raw = readFilmJson(dir, "film.json") as { beats?: unknown } | null;
  const listed: unknown[] = Array.isArray(raw?.beats) ? raw.beats : [];
  const refs = listed.filter((r): r is Ref => {
    const { id, dir: beatDir } = (r ?? {}) as { id?: unknown; dir?: unknown };
    return typeof id === "string" && typeof beatDir === "string";
  });
  const paths = refs.map(beatFile);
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
  const beats = Object.fromEntries(
    refs.flatMap((ref): [string, unknown][] => {
      try {
        return [[ref.id, readFilmJson(dir, beatFile(ref))]];
      } catch (e) {
        if (e instanceof RefusalError) return [];
        throw e;
      }
    }),
  );
  const long = longNames(listed, beats);
  if (long.length > 0) throw unresolved(long);
  return refs;
}

/** The film's validation names a beat's file `beats/<id>/`; a miss names the one its `dir` gives. */
function namingBeatFiles<T>(refs: readonly Ref[], read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof RefusalError) || !e.body.misses) throw e;
    const own = new Map(refs.map((r) => [beatFile({ id: r.id }), beatFile(r)]));
    const misses = e.body.misses.map((m) => ({
      ...m,
      message: m.message.replace(/^beats\/[^/]*\/beat\.json/, (f) => own.get(f) ?? f),
    }));
    throw new RefusalError({ ...e.body, misses });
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
