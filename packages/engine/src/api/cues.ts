/**
 * `framevise cues build`: the route that writes `cues.json`, the cue table the film's files give.
 * It also writes each scene's own times into its folder as `times.js`, which the scene's page loads
 * with a plain script tag: a page reads only its own folder. A submit holds them to the film's.
 * A page that several scenes share gets one with every scene's times, counted as it counts: in the
 * film's seconds.
 * A look is a copy of a scene's folder, so a render of it writes the same files there (`timeLooks`).
 * No step limits it and it starts no job. The film is untrusted: its beat files and words are held
 * to a size before they are read, and its names to a length before it is validated, which repeats
 * them; and a table larger than a check reads is not written. The table
 * goes to a new file renamed over the old one, so a refusal leaves the old one whole and no other
 * name of it is written to.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, posix } from "node:path";
import {
  type BeatFilm,
  beatPlays,
  type CuesBuildResponse,
  type CueTime,
  Film,
  type FormatId,
  filmSources,
  type Miss,
  type Stage,
  voiceSource,
} from "@framevise/spec";
import { CUES_MAX_BYTES } from "../checks/run.ts";
import {
  beatFile,
  beatTakes,
  buildCues,
  type CueIssue,
  type CueTable,
  longNames,
  type Resolved,
  recordingMarks,
  TAKE_FILES,
  type TakeSoundCue,
  takeSoundCues,
  toFrame,
} from "../cues/index.ts";
import { codeOf, filmPath } from "../film/confine.ts";
import { drawnPart, parts } from "../film/picture.ts";
import { type FilmFolder, readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import { ASSEMBLE_KIND } from "../jobs/assemble.ts";
import { HYPERFRAMES_KIND } from "../jobs/hyperframes.ts";
import { MIX_KIND } from "../jobs/mix.ts";
import { readManifest } from "../manifest/write.ts";
import { beatSpans } from "../media/assemble.ts";
import { sounds } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";

const CUES = "cues.json";
const TIMES = "times.js";
const TAKE = "take.json";
/** How a `take.json` of ours starts, as `times.js` has its first line. */
const TAKE_OURS = '{"by":"framevise cues build"';
/** How a `times.js` of ours starts; `cues build` replaces no other. */
const OURS = "// Written by `framevise cues build`";
const TIMES_HEADER =
  `${OURS}: never edit it. Change beat.json or film.json, then run it again.\n` +
  "// Seconds from the start of this scene, for each format.\n";
const SHARED_HEADER = TIMES_HEADER.replace(
  "// Seconds from the start of this scene, for each format.",
  "// Seconds from the start of the film, for each format and scene.",
);
/** The most the beat files, the words and the takes may hold together. A film of 88 s holds under 200 kB. */
const CUE_INPUT_MAX_BYTES = 4 * 2 ** 20;

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const AGAIN = "then run framevise cues build again";
/** A film's voice as `film.json` lists it: without this a take and its slices are never heard. */
const LIST_VOICE =
  'list the take in film.json "sources": [{"id": "voice", "kind": "voice", "take": "<asset id>", ' +
  '"words": "timeline/words.json", "aligner": {"model": "<what timed the words>", "stepMs": 20}}]' +
  ', the words file being [{"id", "text", "start", "end"}] in take seconds, or [] when nobody timed them';

export function buildCueFile(dir: string): CuesBuildResponse {
  const { film, root, table, scenes, drawn } = resolveFilm(dir);
  const text = `${JSON.stringify(table, null, 2)}\n`;
  if (Buffer.byteLength(text) > CUES_MAX_BYTES) {
    throw refuse(
      `the cue table is larger than 4 MiB, the most a check reads: use fewer cues, ${AGAIN}`,
    );
  }
  authorsOwn(
    root,
    scenes.map((s) => s.path),
    drawn.filter((t) => t.text !== undefined).map((t) => t.path),
  );
  replace(root, CUES, text);
  writeScenes(root, scenes, drawn);
  return {
    film: film.id,
    written: CUES,
    marks: Object.keys(table.marks).length,
    cues: table.cues.length,
  };
}

interface Written {
  scenes: { id: string; path: string; text: string }[];
  drawn: { id: string; path: string; text: string | undefined }[];
}

/** Writes each `times.js` and `take.json` that is not what it should be. */
function writeScenes(root: string, scenes: Written["scenes"], drawn: Written["drawn"]): void {
  // A file written again is drawn again, so one whose bytes stay is left alone.
  for (const scene of scenes) {
    if (kept(root, scene.path) !== scene.text) replace(root, scene.path, scene.text);
  }
  for (const { path, text } of drawn) {
    const found = kept(root, path);
    if (text === undefined) {
      // A scene that plays no recording keeps none of ours; a file of another's stays.
      if (found?.startsWith(TAKE_OURS)) rmSync(filmPath(root, path));
    } else if (found !== text) replace(root, path, text);
  }
}

/** The id of the scene that each look's folder is a copy of. */
export type LookScenes = ReadonlyMap<string, string>;

/** What `cues build` would write now for the scene of each look, by its path in the look. */
function inLooks(dir: string, looks: LookScenes): Written & { root: string } {
  const { root, scenes, drawn } = resolveFilm(dir);
  const moved = <T extends { id: string; path: string }>(files: T[]) =>
    [...looks].flatMap(([folder, scene]) =>
      files
        .filter(({ id }) => id === scene)
        .map((file) => ({ ...file, path: posix.join(folder, posix.basename(file.path)) })),
    );
  return { root, scenes: moved(scenes), drawn: moved(drawn) };
}

/** Gives each look its scene's times and take as they are now, whatever its copy came with. */
export function timeLooks(dir: string, looks: LookScenes): void {
  if (looks.size === 0) return;
  const { root, scenes, drawn } = inLooks(dir, looks);
  authorsOwn(
    root,
    scenes.map((s) => s.path),
    drawn.filter((t) => t.text !== undefined).map((t) => t.path),
  );
  writeScenes(root, scenes, drawn);
}

/** A miss for each file `timeLooks` would write or remove: the look was drawn with other times. */
export function lookTimeMisses(dir: string, looks: LookScenes): Miss[] {
  if (looks.size === 0) return [];
  try {
    const { root, scenes, drawn } = inLooks(dir, looks);
    return [...scenes, ...drawn].flatMap(({ path, text }) => {
      const found = kept(root, path);
      if (text === undefined ? !found?.startsWith(TAKE_OURS) : found === text) return [];
      const why = "is not what the film's times and takes give now";
      const fix =
        "framevise render styleframes, which writes it, then framevise submit styleframes";
      return [{ path, message: `${path} ${why}: run ${fix}` }];
    });
  } catch (e) {
    // Times that do not resolve are said by `cueMisses`, of the scene itself.
    if (!(e instanceof RefusalError)) throw e;
    return [];
  }
}

/** A scene's own file under the name `cues build` writes is refused before anything is written. */
function authorsOwn(root: string, times: readonly string[], takes: readonly string[]): void {
  const written = [
    ...times.map((path) => [path, OURS] as const),
    ...takes.map((path) => [path, TAKE_OURS] as const),
  ];
  const misses = written.flatMap(([path, ours]) => {
    if (kept(root, path)?.startsWith(ours) !== false) return [];
    const why = "cues build did not write this file, so it is left as it is";
    const fix = "give yours another name, in the page that loads it too";
    return [{ path, message: `${path} (own-file): ${why}: ${fix}` }];
  });
  if (misses.length === 0) return;
  const message = `${TIMES} and ${TAKE} are the names framevise writes: fix each miss, ${AGAIN}`;
  throw new RefusalError({ error: "validation", message, misses });
}

/**
 * A miss for each scene whose `times.js` or `take.json` is not what `cues build` would write now:
 * stale, or absent where the scene has something to read. One too for each thing the film asks to
 * be heard or seen that nobody will get: a voice or recording no scene plays, and a key sound that
 * sounds for nothing. A film the other checks refuse is left to them.
 */
export function cueMisses(dir: string, stage: Pick<Stage, "id" | "allowedJobs">): Miss[] {
  if (!stage.allowedJobs.includes(HYPERFRAMES_KIND)) return [];
  let folder: Pick<FilmFolder, "film" | "beats" | "takes"> | undefined;
  // What puts a miss right, in the order to run it, naming only what this step allows.
  const then = (scene: string, unheard = false) => {
    const drawn = stage.id === "styleframes" ? "styleframes" : scene;
    // The beat step judges the scene's own video, the other steps the film's.
    const own = stage.id === "beat" && scene !== "all" ? scene : undefined;
    const only = own === undefined ? "" : ` --beat ${own}`;
    // A voice no scene plays yet will have to be mixed once one does.
    const heard = unheard || (folder !== undefined && sounds(folder, own));
    const mix = heard && stage.allowedJobs.includes(MIX_KIND);
    const video = [
      ...(mix ? [`mix${only}`] : []),
      ...(stage.allowedJobs.includes(ASSEMBLE_KIND) ? [`assemble${only}`] : []),
    ];
    const steps = ["cues build", `render ${drawn}`, ...video, `submit ${stage.id}`];
    return `run ${steps.map((step) => `framevise ${step}`).join(", then ")}`;
  };
  try {
    const resolved = resolveFilm(dir);
    folder = resolved;
    const { film, root, scenes, drawn } = resolved;
    const lost = [
      ...unplayed(film, then),
      ...silentSounds(film, resolved.beats, resolved.sounded, then),
    ];
    // Each scene on its own, so one that cannot be read hides no other.
    const stale = scenes.flatMap(({ id, path, text, timed }) => {
      const miss = (why: string) => [{ path, message: why }];
      try {
        const found = kept(root, path);
        if (found === text) return [];
        if (lstatSync(filmPath(root, path), { throwIfNoEntry: false })?.isDirectory()) {
          return miss(`${path} is a folder, not a file: remove it, then ${then(id)}`);
        }
        if (found === undefined && !timed) return [];
        const why =
          found === undefined ? "is missing" : "does not hold the film's times as they are";
        return miss(`${path} ${why}: ${then(id)}`);
      } catch (e) {
        if (!(e instanceof RefusalError)) throw e;
        return miss(
          `${path} cannot be read (${e.message}): put a plain folder where a link is, ` +
            `remove ${path}, then ${then(id)}`,
        );
      }
    });
    const old = drawn.flatMap(({ id, path, text }) => {
      try {
        const found = kept(root, path);
        if (text === undefined ? !found?.startsWith(TAKE_OURS) : found === text) return [];
        const why = found === undefined ? "is missing" : "does not hold the take as it is played";
        return [{ path, message: `${path} ${why}: ${then(id)}` }];
      } catch (e) {
        if (!(e instanceof RefusalError)) throw e;
        // A scene that plays no recording is left to the miss its `times.js` gives.
        if (text === undefined) return [];
        return [{ path, message: `${path} cannot be read (${e.message}): remove it, ${then(id)}` }];
      }
    });
    return [...lost, ...stale, ...old];
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    // A cue that resolves to nothing, or a folder two scenes share: the command names it.
    const unresolvable = (e.body.misses ?? []).filter((m) => UNRESOLVED.test(m.message));
    return unresolvable.map((m) => ({
      ...m,
      message: `${m.message}; fix it, then ${then("all")}`,
    }));
  }
}

/** What to run once a miss is put right, for a scene or for `all`. */
type Then = (scene: string, unheard?: boolean) => string;

/**
 * A line for each voice and each recording no scene plays. `cues build` takes a voice listed
 * before it is sliced; a step that renders does not. A tape with no take yet is no recording:
 * no beat could play it, and the grey film is sent before it is recorded.
 */
function unplayed(film: BeatFilm, then: Then): Miss[] {
  const played = new Set(film.beats.flatMap((b) => beatPlays(b).map((p) => p.source)));
  return filmSources(film).flatMap((source) => {
    if (played.has(source.id)) return [];
    if (source.kind === "recording" && source.take === undefined) return [];
    const { id, kind } = source;
    // The one voice of an old film needs no name, and is put in a scene by its slice.
    const old = kind === "voice" && id === "voice";
    const what = old ? "a voice" : `the ${kind} "${id}"`;
    const lost = kind === "voice" ? "it would be silent" : "it would never be seen";
    const fix = old ? SLICES : `; name it in a beat's "plays", or take it out of "sources"`;
    const why = `the film lists ${what} and no scene plays any of it, so ${lost}`;
    return [
      {
        path: "film.json",
        message: `film.json/sources (unplayed-${kind}): ${why}${fix}; then ${then("all", kind === "voice")}`,
      },
    ];
  });
}

/** A line for each kind of key sound a scene asks for and no recording it plays ever shows. */
function silentSounds(
  film: BeatFilm,
  beats: FilmFolder["beats"],
  sounded: readonly TakeSoundCue[],
  then: Then,
): Miss[] {
  return film.beats.flatMap((ref) => {
    const heard = new Set(sounded.flatMap((c) => (c.beat === ref.id ? [c.kind] : [])));
    const path = beatFile(ref);
    return Object.keys(beats[ref.id]?.takeSounds ?? {}).flatMap((kind) => {
      if (heard.has(kind as TakeSoundCue["kind"])) return [];
      const why =
        `beat "${ref.id}": no recording it plays shows a ${kind}, so this sound is never ` +
        `heard: take it out, or widen a piece in "plays"; then ${then(ref.id)}`;
      return [{ path, message: `${path}/takeSounds/${kind} (silent-take-sound): ${why}` }];
    });
  });
}

/** A miss of `unresolved` or of a slice with no voice: it names the file, the field and the rule. */
const UNRESOLVED = /(beat\.json\S*|film\.json\/beats\/\d+\/(?:voice|plays\S*)) \([a-z-]+\): /;

/** The film's cue table and each scene's `times.js`, or the refusal that says why there are none. */
function resolveFilm(dir: string) {
  const refs = screen(dir);
  const folder = namingBeatFiles(refs, () => readFilm(dir));
  const { film, beats, words, takes = {}, dir: root } = folder;
  if (!("beats" in film)) {
    throw refuse(
      "the film is one composition, so it has no beats to build cues from: " +
        `list beats in film.json instead of composition, ${AGAIN}`,
    );
  }
  oneFolderEach(root, film.beats);
  listedVoice(film);
  const { table, issues } = buildCues({ film, beats, words, takes });
  if (issues.length > 0) throw unresolved(issues);
  const own = sceneTimes(film, beats, takes, table);
  const scenes = [...own, ...sharedTimes(root, film, own)];
  const drawn = takeFiles(film, takes);
  // Placed here too, so a film past the engine's caps is refused before anything is written.
  const sounded = takeSoundCues(film, beats, takes);
  return { film, beats, takes, root, table, scenes, drawn, sounded };
}

/** Each scene's `take.json`, or no text for a scene that plays no recording. */
function takeFiles(film: BeatFilm, takes: NonNullable<FilmFolder["takes"]>) {
  const drawn = beatTakes(film, takes);
  return film.beats.map((ref) => {
    const own = drawn.get(ref.id);
    return {
      id: ref.id,
      path: beatFile(ref).replace(/beat\.json$/, TAKE),
      text: own && `${JSON.stringify({ by: "framevise cues build", ...own })}\n`,
    };
  });
}

/** A slice of a voice no source lists would be dropped, and the film would be silent. */
function listedVoice(film: BeatFilm): void {
  if (voiceSource(film)) return;
  const misses = film.beats.flatMap((ref, i) => {
    if (!ref.voice) return [];
    const why = `the scene "${ref.id}" has a slice of a voice and the film lists none`;
    return [{ message: `film.json/beats/${i}/voice (no-voice-source): ${why}; ${LIST_VOICE}` }];
  });
  if (misses.length === 0) return;
  const message = `the film lists no voice: fix each miss, ${AGAIN}`;
  throw new RefusalError({ error: "validation", message, misses });
}

/** Two scenes in one folder would write one `times.js` over the other. */
function oneFolderEach(root: string, scenes: BeatFilm["beats"]): void {
  const taken = new Map<string, string>();
  const misses = scenes.flatMap((ref) => {
    const file = normalize(beatFile(ref));
    // By the folder on disk: a disk that ignores case takes `beats/x` and `beats/X` for one.
    const { dev, ino } = statSync(join(root, dirname(file)), { bigint: true });
    const other = taken.get(`${dev}:${ino}`);
    taken.set(`${dev}:${ino}`, ref.id);
    if (other === undefined) return [];
    const why =
      `the scenes "${other}" and "${ref.id}" both use this folder: ` +
      "give each its own dir in film.json";
    return [{ message: `${file} (shared-dir): ${why}` }];
  });
  if (misses.length === 0) return;
  const message = `two scenes use one folder: fix each miss, ${AGAIN}`;
  throw new RefusalError({ error: "validation", message, misses });
}

const markOf = (cue: CueTable["cues"][number]) => `beat:${cue.beat}.cue:${cue.name}`;

/**
 * Each scene's `times.js`: its triggers, cues and effects as the table has them, and when each of
 * its texts comes and goes, in seconds from the frame the scene starts on. A scene draws its frame
 * `n` at `n / fps`, so each time lands on the frame the table gives it.
 */
function sceneTimes(
  film: BeatFilm,
  beats: FilmFolder["beats"],
  takes: NonNullable<FilmFolder["takes"]>,
  table: CueTable,
) {
  const events = recordingMarks(film, takes);
  const formats = Object.keys(film.formats) as FormatId[];
  const spans = beatSpans(film.beats, film.fps);
  const named = new Map<string, Resolved>(Object.entries(table.marks));
  const own = new Map<string, CueTable["cues"]>();
  for (const cue of table.cues) {
    if (cue.kind === "cue" && cue.index === undefined) named.set(markOf(cue), cue);
    const list = own.get(cue.beat) ?? [];
    list.push(cue);
    own.set(cue.beat, list);
  }
  const issues: CueIssue[] = [];
  let start = 0;
  const scenes = film.beats.map((ref, i) => {
    const began = start;
    start += ref.dur;
    const beat = beats[ref.id];
    const cues = own.get(ref.id) ?? [];
    // Rounded down: a page asks `t >= time` at the frame itself, which a value rounded up misses.
    const from = spans[i]?.from ?? 0;
    const since = (frame: number, start: number) =>
      Math.floor(((frame - start) * 1e6) / film.fps) / 1e6;
    /** A text's time in a format; 0, with an issue, when it names nothing. */
    const textTime = (time: CueTime, format: FormatId, path: string, start: number): number => {
      const local = (frame: number) => since(frame, start);
      if ("t" in time) return local(toFrame(began + time.t, film.fps));
      const event = events.within?.(ref.id, time.mark);
      if (event && "t" in event) return local(toFrame(event.t + (time.offset ?? 0), film.fps));
      const found = named.get(time.mark);
      if (!found) {
        const file = beatFile(ref);
        const message = event
          ? `"${time.mark}": ${event.why}`
          : `"${time.mark}" names no mark of a source and no single beat cue`;
        issues.push({ rule: "unknown-mark", file, path, message });
        return 0;
      }
      const t = (found.formats?.[format] ?? found.t) + (time.offset ?? 0);
      return local(toFrame(t, film.fps));
    };
    const times = (format: FormatId, inFilm = false) => {
      const own = inFilm ? 0 : from;
      const at = (cue: CueTable["cues"][number]) => since(cue.frames[format] ?? 0, own);
      const of = (kind: "trigger" | "cue" | "sfx") => cues.filter((c) => c.kind === kind);
      // Added to in place: a list copied for each item takes the square of its length.
      const lists = new Map<string, number | number[]>();
      for (const cue of of("cue")) {
        const list = lists.get(cue.name);
        if (cue.index === undefined) lists.set(cue.name, at(cue));
        else if (Array.isArray(list)) list.push(at(cue));
        else lists.set(cue.name, [at(cue)]);
      }
      const texts = new Map<string, { on: number; off: number }[]>();
      for (const [n, text] of (beat?.text ?? []).entries()) {
        const on = textTime(text.on, format, `/text/${n}/on`, own);
        const off = textTime(text.off, format, `/text/${n}/off`, own);
        const shown = texts.get(text.id);
        if (shown) shown.push({ on, off });
        else texts.set(text.id, [{ on, off }]);
      }
      return {
        ...(inFilm ? { from: since(from, 0) } : {}),
        dur: ref.dur,
        triggers: Object.fromEntries(of("trigger").map((c) => [c.name, at(c)])),
        cues: Object.fromEntries(lists),
        sfx: Object.fromEntries(of("sfx").map((c) => [c.name, at(c)])),
        text: Object.fromEntries(texts),
      };
    };
    const lines = formats.map((f) => `  ${JSON.stringify(f)}: ${JSON.stringify(times(f))},\n`);
    return {
      id: ref.id,
      path: beatFile(ref).replace(/beat\.json$/, TIMES),
      text: `${TIMES_HEADER}window.TIMES = {\n${lines.join("")}};\n`,
      timed: cues.length > 0 || (beat?.text?.length ?? 0) > 0,
      inFilm: (format: FormatId) => times(format, true),
    };
  });
  if (issues.length > 0) throw unresolved(issues);
  return scenes;
}

/** The `times.js` beside each page that scenes share: every scene of the film, in its seconds. */
function sharedTimes(root: string, film: BeatFilm, scenes: ReturnType<typeof sceneTimes>) {
  const shared = parts(film)
    .map((part) => drawnPart(root, film, part))
    .flatMap((part) => (part.ofFilm ? Object.values(part.roots).map((page) => dirname(page)) : []));
  if (shared.length === 0) return [];
  const lines = (Object.keys(film.formats) as FormatId[]).map((format) => {
    const each = scenes.map(
      ({ id, inFilm }) => `    ${JSON.stringify(id)}: ${JSON.stringify(inFilm(format))},\n`,
    );
    return `  ${JSON.stringify(format)}: {\n${each.join("")}  },\n`;
  });
  const text = `${SHARED_HEADER}window.TIMES = {\n${lines.join("")}};\n`;
  const timed = scenes.some((s) => s.timed);
  return [...new Set(shared)].map((folder) => ({
    ...{ id: "all", path: posix.join(folder, TIMES), text, timed },
  }));
}

/** What lies at `path` of the film; undefined when no file is there. A link is refused. */
function kept(root: string, path: string): string | undefined {
  if (!lstatSync(filmPath(root, path), { throwIfNoEntry: false })?.isFile()) return undefined;
  return readFilmFile(root, path).toString("utf8");
}

/** A word no one scene plays is put right in film.json, not where the cue names it. */
const SLICES = `; each scene names its part of the take in film.json, "voice": {"slice": [from, to], "at": 0}`;

const unresolved = (issues: readonly CueIssue[]) =>
  new RefusalError({
    error: "validation",
    message: `the cues do not resolve, so ${CUES} was not written: fix each miss, ${AGAIN}`,
    misses: issues.map((i) => {
      const how = i.rule === "unplaced-word" && !i.message.includes('"plays"') ? SLICES : "";
      return { message: `${i.file}${i.path} (${i.rule}): ${i.message}${how}` };
    }),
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
  for (const source of film.success ? filmSources(film.data) : []) {
    if (source.kind === "voice") paths.push(source.words);
    else if (source.take !== undefined) paths.push(...takePaths(dir, source.take));
  }
  let total = 0;
  for (const path of paths) {
    try {
      total += statSync(join(dir, path)).size;
    } catch {
      continue;
    }
    if (total > CUE_INPUT_MAX_BYTES) {
      throw refuse(
        `${path} takes the beat files, words and takes to more than 4 MiB, the most cues build reads: ` +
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

/** The files of the take `id` the engine reads; none when the film reader is to refuse it. */
function takePaths(dir: string, id: string): string[] {
  try {
    const row = readManifest(dir).find((r) => r.id === id);
    return (row?.files ?? []).flatMap((f) =>
      Object.hasOwn(TAKE_FILES, posix.basename(f.path)) ? [f.path] : [],
    );
  } catch (e) {
    if (e instanceof RefusalError) return [];
    throw e;
  }
}

/** The film's validation names a beat's file `beats/<id>/`; a miss names the one its `dir` gives. */
function namingBeatFiles<T>(refs: readonly Ref[], read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof RefusalError) || !e.body.misses) throw e;
    const own = new Map(refs.map((r) => [beatFile({ id: r.id }), beatFile(r)]));
    const misses = e.body.misses.map((m) => {
      const message = m.message.replace(/^beats\/[^/]*\/beat\.json/, (f) => own.get(f) ?? f);
      const unlisted = message.includes('(unknown-source): "voice:');
      return { ...m, message: unlisted ? `${message}; ${LIST_VOICE}` : message };
    });
    throw new RefusalError({ ...e.body, misses });
  }
}

/**
 * Writes `path` of the film through `filmPath`, which refuses a link, by a rename over the old
 * file. The new file is made at the film's root under one name, which a later write clears.
 */
function replace(dir: string, path: string, text: string): void {
  const temp = `.${CUES}.${randomUUID()}.tmp`;
  filmPath(dir, path);
  try {
    writeFileSync(filmPath(dir, temp), text, { flag: "wx" });
    renameSync(filmPath(dir, temp), filmPath(dir, path));
  } catch (e) {
    rmSync(filmPath(dir, temp), { force: true });
    if (e instanceof RefusalError) throw e;
    throw refuse(
      `${path} cannot be written (${String(codeOf(e))}): make its folder writable, and ` +
        `remove a folder at ${path}, ${AGAIN}`,
    );
  }
}
