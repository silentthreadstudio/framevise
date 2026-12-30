/**
 * The `voice-kokoro` job: the audio worker speaks the lines, then finds their words, in one place
 * in the queue. Both are made in a folder of their own and moved in whole once both read, so a job
 * that fails, is cancelled or dies leaves no take. `uv` runs with `--no-sync --offline`: a job installs
 * and downloads nothing. The lines reach the worker in a job file, never through a shell. A worker
 * that shows no sign of work (`attended`) is stopped with its children and tried once more.
 *
 * The take's manifest row is left in `.fv/voice/<take>.json` before the take is moved in. The row
 * is written into the manifest only from there, and only when the journal's done job holds the
 * same hashes (`api/voice.ts`), so an engine stopped between the two still adopts the take, and a
 * take no job finished is never trusted.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  AlignOutput,
  type Asset,
  askFor,
  type HeardLine,
  installCommand,
  type SaidLine,
  SpeakOutput,
  type VoiceLines,
  WorkerResult,
} from "@framevise/spec";
import { audioFault } from "../client/fetched.ts";
import { parseWords } from "../cues/index.ts";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { readFilmJson } from "../film/read.ts";
import { QUIET_MS } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import { AUDIO_WORKER } from "./mix.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { RunContext, Runner } from "./runner.ts";

export const VOICE_KIND = "voice-kokoro";
/** The `tool` of the rows this job writes. */
export const VOICE_TOOL = "framevise job run voice";
/** The aligner's time step, `STEP` in `workers/audio/fv_audio/align.py`; a test holds them equal. */
export const ALIGNER_STEP_MS = 80;
/** The most one take runs: what one `align` job takes (`LIMIT` in the same file). */
export const TAKE_SECONDS_MAX = 120;
/** The folder of the pending rows, under `.fv`, which no fingerprint counts. */
export const PENDING_ROWS = ".fv/voice";

export interface LocalVoiceOptions {
  /** The audio worker's folder; `AUDIO_WORKER` when absent. */
  worker?: string;
  /** What runs in place of the worker's `uv run …` command line; a stand-in in tests. */
  command?: (argv: readonly string[]) => readonly string[];
  /** Where `uv` is looked for; the engine's PATH when absent. */
  searchPath?: string;
  /** How long the worker may show no sign of work before it is stopped; `QUIET_MS` when absent. */
  quietMs?: number;
}

/** What each worker task makes in its out folder, and what a person calls its work. */
const TASKS = {
  speak: { file: "take.wav", doing: "speaking the lines" },
  align: { file: "words.json", doing: "finding the words" },
} as const;

export interface LocalVoiceInput extends VoiceLines {
  /** The film folder. */
  dir: string;
  /** The take's name: its folder under `voice/` and its asset id. */
  take: string;
  voice: string;
  speed: number;
  /** A hash of the lines and settings. */
  settings: string;
}

/** A take's manifest row, waiting for its job to be done. */
export interface PendingRow {
  job: string;
  row: Asset;
}

export const takeFolder = (take: string) => `voice/${take}`;
export const pendingRow = (take: string) => `${PENDING_ROWS}/${take}.json`;

const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

/** What installs the local voice, and how big it is. */
export function installHelp(worker: string): string {
  const uv = (rest: string) => rest.replace("@", quoted(worker));
  return (
    "to install the local voice (Apple silicon, macOS 15 or later; about 1.6 GB of models, once, " +
    `and Python packages), run \`${installCommand("voices")}\` in a terminal, or press Install in the ` +
    "app under Tools. It runs: " +
    `${uv("uv sync --project @ --inexact --frozen --no-dev --group speaking")}; ` +
    `${uv("uv run --no-sync --project @ fetch-models speaking")} (342 MB); ` +
    `${uv("uv run --no-sync --project @ fetch-models aligning")} (1277 MB)`
  );
}

/** Why the voice cannot run here, in words that say what to run; undefined when it can. */
export function cannotSpeak(options: LocalVoiceOptions = {}): string | undefined {
  if (options.command) return undefined;
  const worker = options.worker ?? AUDIO_WORKER;
  if (!existsSync(join(worker, "pyproject.toml"))) {
    return `framevise job run voice needs the audio worker's folder, and there is none at ${worker}: install framevise again`;
  }
  const places = (options.searchPath ?? process.env.PATH ?? "").split(delimiter);
  if (!places.some((place) => place !== "" && existsSync(join(place, "uv")))) {
    return `framevise job run voice needs uv, which runs the audio tools, and it is not on this computer: ${askFor("uv")}`;
  }
  // Without it, `uv run` would make an empty one, and fetch a Python for it if none is there.
  if (!existsSync(join(worker, ".venv"))) {
    return `the local voice is not installed, and nothing was downloaded: ${installHelp(worker)}`;
  }
  // The voice installs nothing by itself, so after an update it says what it needs.
  const old = audioFault(worker, true);
  if (old) return `${old} Nothing was downloaded: ${askFor("voices")}`;
  return undefined;
}

export function localVoiceRunner(options: LocalVoiceOptions = {}): Runner {
  const { worker = AUDIO_WORKER, command, quietMs = QUIET_MS } = options;

  /** One worker task through its job file; its output, or what it said went wrong. */
  const task = async (
    name: keyof typeof TASKS,
    input: { outDir: string; [field: string]: unknown },
    dir: string,
    ctx: RunContext,
  ) => {
    const job = join(dir, `${name}.json`);
    const result = join(dir, `${name}.result.json`);
    writeFileSync(job, JSON.stringify({ id: ctx.job, task: name, input }));
    const argv = ["uv", "run", "--no-sync", "--offline", "--project", worker, name];
    argv.push("--in", job, "--out", result);
    const { file, doing } = TASKS[name];
    // The stopped try's result and output, half written too: the worker writes over no output.
    const onRetry = () => {
      rmSync(result, { force: true });
      for (const entry of readdirSync(input.outDir)) {
        if (entry === file || entry.startsWith(`.${file}.`)) {
          rmSync(join(input.outDir, entry), { force: true });
        }
      }
    };
    const exit = await ctx.exec(command ? command(argv) : argv, { quietMs, onRetry });
    if (exit.hung) {
      throw new Error(
        `the voice stopped working twice while ${doing}, and was stopped, so no take was made: ` +
          "try again; if it happens again, restart framevise",
      );
    }
    const how = exit.error ?? (exit.signal ? `signal ${exit.signal}` : `exit ${exit.code}`);
    const died = (what: string) =>
      new Error(`the voice worker ${what} (${how}): ${exit.stderr.trim() || "no output"}`);
    if (exit.error || !existsSync(result)) {
      throw died(existsSync(result) ? "did not finish" : "wrote no result");
    }
    const said = WorkerResult.parse(JSON.parse(readFileSync(result, "utf8")));
    if (!said.ok) {
      const missing = /install group|fetch-models/.test(said.error);
      const help = missing ? `; nothing was downloaded: ${installHelp(worker)}` : "";
      throw new Error(`the voice could not ${name}: ${said.error}${help}`);
    }
    if (exit.code !== 0) throw died("failed after writing its result");
    return said.output;
  };

  return {
    kind: VOICE_KIND,
    resources: () => declared(PEAKS[VOICE_KIND]),
    run: async (raw, ctx) => {
      const input = raw as LocalVoiceInput;
      const { dir, take, lines, spoken, voice, speed, settings } = input;
      const folder = takeFolder(take);
      mkdirSync(filmPath(dir, "voice"), { recursive: true });
      for (const entry of readdirSync(filmPath(dir, "voice"))) {
        if (entry.startsWith(`.${take}.`) && entry.endsWith(".tmp")) {
          rmSync(filmPath(dir, `voice/${entry}`, { linkItself: true }), {
            recursive: true,
            force: true,
          });
        }
      }
      /** A take is never written over. */
      const free = () => {
        if (lstatSync(filmPath(dir, folder, { linkItself: true }), { throwIfNoEntry: false })) {
          throw new Error(`${folder} is there already, and a take is never written over`);
        }
      };
      free();
      const temp = `voice/.${take}.${randomUUID()}.tmp`;
      const jobs = mkdtempSync(join(tmpdir(), "fv-voice-"));
      let kept = false;
      try {
        mkdirSync(filmPath(dir, temp));
        const outDir = filmPath(dir, temp);
        const forms = spoken ? { spoken } : {};
        const made = SpeakOutput.parse(
          await task("speak", { lines, voice, speed, ...forms, outDir }, jobs, ctx),
        );
        const audio = filmPath(dir, `${temp}/take.wav`);
        const { duration } = await probe(audio, ctx.exec);
        if (duration > TAKE_SECONDS_MAX) {
          throw new Error(
            `the lines make ${Math.ceil(duration)} s of speech, and a take may be ${TAKE_SECONDS_MAX} s at most: ` +
              "shorten voice/lines.json",
          );
        }
        ctx.progress(0.5);
        const found = AlignOutput.parse(
          await task("align", { audio, lines, ...forms, outDir }, jobs, ctx),
        );
        if (parseWords(readFilmJson(dir, `${temp}/words.json`)).length === 0) {
          throw new Error("the voice worker found no words");
        }
        const files = [];
        for (const file of ["take.wav", "words.json"]) {
          const sha256 = await fileDigest(filmPath(dir, `${temp}/${file}`), { signal: ctx.signal });
          files.push({ path: `${folder}/${file}`, sha256 });
        }
        const amounts = both(made.amounts, found.amounts);
        const numbers = both(made.numbers, found.numbers);
        const row: Asset = {
          id: take,
          kind: "audio",
          files,
          tool: VOICE_TOOL,
          model: made.model,
          capability: "voice",
          provider: "kokoro",
          params: {
            voice,
            speed,
            lines,
            ...forms,
            settings,
            seconds: Number(duration.toFixed(3)),
            revision: made.revision,
            aligner: { model: found.model, revision: found.revision, stepMs: ALIGNER_STEP_MS },
            amounts,
            numbers,
            heard: heardLines(lines, spoken, [...amounts, ...numbers]),
          },
          cost: { credits: 0 },
          licence: { id: "Apache-2.0", commercial: "yes" },
          made: { job: ctx.job, at: new Date().toISOString() },
        };
        mkdirSync(filmPath(dir, PENDING_ROWS), { recursive: true });
        const pending: PendingRow = { job: ctx.job, row };
        const part = `${pendingRow(take)}.tmp`;
        writeFileSync(filmPath(dir, part), JSON.stringify(pending));
        renameSync(filmPath(dir, part), filmPath(dir, pendingRow(take)));
        ctx.signal.throwIfAborted();
        free();
        renameSync(filmPath(dir, temp), filmPath(dir, folder));
        kept = true;
        const from = { sound: settings };
        return { credits: 0, made: files.map((file) => ({ ...file, from })) };
      } finally {
        rmSync(filmPath(dir, temp), { recursive: true, force: true });
        if (!kept) rmSync(filmPath(dir, pendingRow(take)), { force: true });
        rmSync(jobs, { recursive: true, force: true });
      }
    },
  };
}

// How the worker takes a word apart and matches a key of `spoken` (`fv_audio/spoken.py`).
const OPENING = "[]{}()`\"'“”‘’";
const CLOSING = `${OPENING}.,;:!?…—–`;
const HEARD_MARKS = '.,;:!?…—“”"()';
/** What parts two words for the worker: `\uFEFF` does not, as it does for `\s`. */
const SPACE = /[^\S\uFEFF]+/;

function split(word: string): [string, string, string] {
  let start = 0;
  let end = word.length;
  while (start < end && OPENING.includes(word.charAt(start))) start++;
  while (end > start && CLOSING.includes(word.charAt(end - 1))) end--;
  return [word.slice(0, start), word.slice(start, end), word.slice(end)];
}

const keyOf = (words: string) =>
  split(words)[1]
    .normalize("NFC")
    .replace(/[\u2010\u2011]/g, "-")
    .toLowerCase();

/** The form in place of `written`, between the punctuation around it that the voice hears. */
function around(written: string, form: string): string {
  const [lead, , tail] = split(written.replace(/^[[\]{}`]+|[[\]{}`]+$/g, ""));
  const kept = (marks: string) => [...marks].filter((c) => HEARD_MARKS.includes(c)).join("");
  return `${kept(lead)}${form}${kept(tail)}`;
}

/**
 * How the worker reads each line with `spoken`, the longest key first: its words in stretches, each
 * as written and with the key that says it otherwise, when one does.
 */
function readings(lines: string[], spoken: Record<string, string>) {
  const forms = new Map(Object.keys(spoken).map((key) => [keyOf(key), key]));
  const keys = [...forms.keys()];
  const longest = Math.max(1, ...keys.map((key) => key.split(SPACE).filter(Boolean).length));
  // Only as many words as some key has, the most first, as the worker counts them.
  const sizes = [...new Set(keys.map((key) => key.split(" ").length))]
    .filter((n) => n > 1 && n <= longest)
    .sort((a, b) => b - a);
  return lines.map((line) => {
    const words = line.split(SPACE).filter(Boolean);
    const said: { written: string; key: string | undefined }[] = [];
    for (let i = 0; i < words.length; ) {
      const stretch = (n: number) => words.slice(i, i + n).join(" ");
      const n =
        sizes.find((size) => i + size <= words.length && forms.has(keyOf(stretch(size)))) ?? 1;
      said.push({ written: stretch(n), key: forms.get(keyOf(stretch(n))) });
      i += n;
    }
    return { line, said };
  });
}

/** The keys of `spoken` that some line is said with. */
export function usedKeys(lines: string[], spoken: Record<string, string>): Set<string> {
  const said = readings(lines, spoken).flatMap((reading) => reading.said);
  return new Set(said.flatMap(({ key }) => (key === undefined ? [] : [key])));
}

/**
 * Every line in order, as written and as heard: the worker's own reading where it gave one in
 * `read`, its `amounts` and `numbers`, which also says ranges as words; else the forms of `spoken`.
 */
export function heardLines(
  lines: string[],
  spoken: Record<string, string> = {},
  read: SaidLine[] = [],
): HeardLine[] {
  const told = new Map(read.map((r) => [r.line, r.said]));
  return readings(lines, spoken).map(({ line, said }) => {
    let phonemes = false;
    const words = said.map(({ written, key }) => {
      const form = key === undefined ? undefined : spoken[key];
      if (form === undefined) return written;
      phonemes ||= form.startsWith("/");
      return around(written, form);
    });
    const heard = { line, said: told.get(line) ?? words.join(" ") };
    return phonemes ? { ...heard, note: "listen to this one" as const } : heard;
  });
}

/** The lines of the two tasks, each once: `align` also lists a word it has no words for. */
function both(a: SaidLine[] = [], b: SaidLine[] = []): SaidLine[] {
  const all = new Map([...a, ...b].map((s) => [JSON.stringify(s), s]));
  return [...all.values()];
}
