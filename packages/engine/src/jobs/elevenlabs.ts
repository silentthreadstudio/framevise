/**
 * The ElevenLabs voice runner: one request to the with-timestamps endpoint, giving the take
 * (`take.mp3`) and its words (`words.json`, the shape `parseWords` reads) in the job's folder. It
 * starts no process. The key and voice id are read fresh for each job (`secrets.ts`) and go only
 * into the request: every error is written here, never passed on from `fetch` or the server, since
 * either may quote the URL, a header or part of a key. A folder that already holds a take is
 * refused, so a paid take is never written over (D66), and so is one that a link leads to or that
 * is not inside the film. All of it is looked at again right before the speech request: a take, a
 * link or a file that arrived while the job waited stops it, with nothing sent.
 *
 * A 200 from the speech request may be billed, so what it sent is never thrown away: when no take
 * comes of it (unusable, cut off, cancelled, unwritable), the audio and the alignment that arrived
 * go to `<out>.failed-<job id>`, or, when that cannot be written without a link, to
 * `failed-voice/<job id>` in the engine home, readable by its owner only, and the error says why,
 * where and what it cost. Nothing is retried. A file left empty or half written is removed.
 *
 * Before anything is paid for, a small file is written where the take goes and removed again: a
 * folder that cannot be written sends nothing, since its owner can still cure it.
 *
 * The film folder must be the one the take was asked for, by the disk's own identity of it: one
 * that was moved or deleted before the speech request sends nothing, and after it the take goes to
 * the engine home, so nothing is made at the old path.
 *
 * At most `REQUESTS_AT_ONCE` jobs ask at once; the rest wait in the order they were submitted, and
 * a second job for a folder that one already asks for is refused with nothing sent.
 *
 * Credits: the estimate is journaled before the speech request is sent, and replaced by the
 * `character-cost` of whatever answers. Without that header a 4xx counts 0; a 5xx, a 200, a
 * redirect and no answer at all keep the estimate, since the voice may have been made; only an
 * error that proves the request never left counts 0.
 * Each request, its body included, has `REQUEST_TIMEOUT_MS` to finish.
 *
 * API: https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps and
 * https://elevenlabs.io/docs/api-reference/models/list
 */
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { engineHome } from "../client/paths.ts";
import { parseWords, type Word } from "../cues/index.ts";
import { filmPath, filmRelative, realTarget } from "../film/confine.ts";
import { declared, PEAKS } from "./peaks.ts";
import { PaidError, type RunContext, type Runner } from "./runner.ts";
import { ELEVENLABS_KEY, ELEVENLABS_VOICE, readSecrets } from "./secrets.ts";

export const ELEVENLABS_KIND = "voice-elevenlabs";
export const ELEVENLABS_PROVIDER = "elevenlabs";
export { ELEVENLABS_KEY, ELEVENLABS_VOICE };
/** How long one request may take: 4 minutes, far more than a short script needs to be spoken. */
export const REQUEST_TIMEOUT_MS = 240_000;
/**
 * How many jobs may have requests open at once: 2, what ElevenLabs' smallest plan allows
 * (https://elevenlabs.io/docs/help-center/technical/api-error-code-429), so a queue of takes is not
 * answered with HTTP 429 and a mistake spends at most two at a time.
 */
export const REQUESTS_AT_ONCE = 2;

const API = "https://api.elevenlabs.io";

/**
 * Credits per character, for the estimate. These models cost $0.08 per 1,000 characters
 * (https://elevenlabs.io/pricing/api) and a plan sets the credits that is: 0.40 to 0.48 on the paid
 * plans (that page's allowances over the plan's credits), so the highest. A model not listed here
 * is estimated at 1, the website rate (https://elevenlabs.io/pricing). The models list is no help:
 * the cap is checked before any request.
 */
const RATES: Record<string, number> = {
  eleven_v4: 0.48,
  eleven_v3: 0.48,
  eleven_multilingual_v2: 0.48,
};

export interface ElevenLabsInput {
  /** The script's lines, spoken in order. */
  lines: string[];
  /** The model id, such as `eleven_v4`; it must be in the account's model list. */
  model: string;
  /** The film folder. */
  film: string;
  /** The folder the take and the words go to, inside the film folder. */
  out: string;
}

export interface ElevenLabsOutput {
  take: string;
  words: string;
  model: string;
  /** Characters sent. */
  characters: number;
  /** Credits estimated before the request. */
  estimate: number;
  /** Credits the `character-cost` response header reports; null when it reports none. */
  charged: number | null;
}

export interface ElevenLabsOptions {
  /** The API's base URL; a test points it at a fake server. */
  api?: string;
  /**
   * Where the key, the voice id and `FRAMEVISE_HOME` are read from. There is no default: the
   * engine's start passes `process.env`, a test a fake home and fake keys.
   */
  env: NodeJS.ProcessEnv;
  /** Each request's time limit; `REQUEST_TIMEOUT_MS` by default. */
  timeoutMs?: number;
  /** How a file's bytes are written; a test fails it as a full disk would. */
  write?: Write;
}

/** Writes `data` to `fd`, the file just opened at `path`. */
type Write = (path: string, fd: number, data: string | Uint8Array) => void;

export function elevenLabsRunner(options: ElevenLabsOptions): Runner {
  if (!options?.env) {
    throw new Error("the voice runner needs an env to read its key and FRAMEVISE_HOME from");
  }
  const api = options.api ?? API;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const write: Write = options.write ?? ((_, fd, data) => writeFileSync(fd, data));
  const turn = turns(REQUESTS_AT_ONCE);
  /** The folders being asked for, by the job that asks: each as the disk has it. */
  const asked = new Map<string, string>();
  return {
    kind: ELEVENLABS_KIND,
    provider: ELEVENLABS_PROVIDER,
    resources(raw) {
      const input = parseInput(raw);
      return {
        ...declared(PEAKS["voice-elevenlabs"]),
        credits: estimate(script(input), input.model),
      };
    },
    async run(raw, ctx) {
      const input = parseInput(raw);
      const text = script(input);
      const folder = resolve(input.out);
      const take = join(folder, "take.mp3");
      const words = join(folder, "words.json");
      const filmAsked = folderId(input.film);
      if (filmAsked === undefined) {
        throw new Error(`there is no film folder at ${input.film}: nothing was sent`);
      }
      /** Throws once the film folder is no longer the one this take was asked for. */
      const here = () => {
        if (folderId(input.film) !== filmAsked) {
          throw new Error(`the film folder ${input.film} was moved or deleted`);
        }
      };
      const under = filmRelative(input.film, folder);
      if (under === "") throw new Error("give the take a folder in the film folder, not itself");
      /** Where to write `path` of the film; asked before the request, so a refusal costs nothing. */
      const own = (path: string) => filmPath(input.film, path);
      /** Throws when the take cannot go to its folder; nothing is charged for asking. */
      const free = () => {
        here();
        for (const file of [take, words]) {
          own(join(under, basename(file)));
          // Refuses a file where a folder of the way goes.
          realTarget(file);
        }
        const held = [take, words].find((path) => existsSync(path));
        if (held) throw new Error(`${held} already holds a take: give this one another folder`);
        writable();
      };
      /** Writes and removes a small file where the take goes, or where its folder is made. */
      const writable = () => {
        let at = own(under);
        while (!existsSync(at)) at = dirname(at);
        const trial = join(at, `.write-check-${ctx.job}`);
        try {
          writeNew(write, trial, "framevise");
          rmSync(trial);
        } catch (e) {
          const { code, message } = e as NodeJS.ErrnoException;
          throw new Error(`${folder} cannot be written (${code ?? message})`);
        }
      };
      /** `free`, before anything is paid for. */
      const unpaid = () => {
        try {
          free();
        } catch (e) {
          throw new Error(`${(e as Error).message}; nothing was sent`);
        }
      };
      unpaid();
      // Claimed and queued before anything is awaited, so both keep the order of the submits.
      // The real folder, whatever link or letters spell it: macOS reads two cases or two
      // Unicode forms of a name as one. Lower then upper case, so "ß", "ẞ" and "SS" are one, and
      // both small sigmas.
      const claim = realTarget(folder).normalize("NFC").toLowerCase().toUpperCase();
      const by = asked.get(claim);
      if (by !== undefined) {
        throw new Error(
          `${folder} is already being asked for by job ${by}: nothing was sent; ` +
            "wait for that job, or give this one another folder",
        );
      }
      asked.set(claim, ctx.job);
      let done: (() => void) | undefined;
      try {
        done = await turn(ctx);
        return await ask();
      } finally {
        asked.delete(claim);
        done?.();
      }

      async function ask() {
        const [key, voice] = readSecrets([ELEVENLABS_KEY, ELEVENLABS_VOICE], options.env) as [
          string,
          string,
        ];
        if (!/^[A-Za-z0-9_-]+$/.test(voice)) {
          throw new Error(`${ELEVENLABS_VOICE} is not a voice id: set it again`);
        }
        /** A request's signal, and what to say once its time limit is what ended it. */
        const within = (): Limit => {
          const timer = AbortSignal.timeout(timeoutMs);
          return {
            signal: AbortSignal.any([ctx.signal, timer]),
            late: () =>
              timer.aborted ? `ElevenLabs timed out after ${timeoutMs / 1000} s` : undefined,
          };
        };

        const listing = within();
        const models = await call(`${api}/v1/models`, key, listing);
        checkModel(await json(models, listing), input.model, text);
        unpaid();
        const speech = within();
        const response = await call(
          `${api}/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`,
          key,
          speech,
          { text, model_id: input.model },
          { estimate: estimate(text, input.model), spend: ctx.spend },
        );
        const charged = costOf(response);
        const arrived = await receive(response, speech);
        let landed = false;
        try {
          here();
          const spoken = read(arrived, text);
          ctx.signal.throwIfAborted();
          mkdirSync(own(under), { recursive: true });
          writeNew(write, own(join(under, "take.mp3")), spoken.audio);
          landed = true;
          const list = `${JSON.stringify(spoken.words, null, 2)}\n`;
          writeNew(write, own(join(under, "words.json")), list);
        } catch (e) {
          const spent =
            charged === null
              ? `it may already be charged (an estimated ${estimate(text, input.model)} credits; ElevenLabs sent no character-cost header)`
              : `ElevenLabs charged ${charged} credits`;
          const aside = `${under}.failed-${ctx.job}`;
          const home = join(engineHome(options.env), "failed-voice", ctx.job);
          const places: Place[] = [{ folder: home, into: (name) => join(home, name), owner: true }];
          // Beside the take, unless that would make a film folder where this one was.
          if (folderId(input.film) === filmAsked) {
            const into = (name: string) => own(join(aside, name));
            places.unshift({ folder: `${folder}.failed-${ctx.job}`, into });
          }
          const copy = keepSomewhere(write, places, arrived, [key, voice]);
          // A whole take in its own folder is what to say first: it must not be paid for again.
          const said = landed
            ? [`the whole take is at ${take}, without its words`, copy.kept && copy.said]
            : [copy.said];
          const parts = [(e as Error).message, ...said, spent].filter(Boolean);
          throw new PaidError(parts.join("; "));
        }

        const output: ElevenLabsOutput = {
          take,
          words,
          model: input.model,
          characters: [...text].length,
          estimate: estimate(text, input.model),
          charged,
        };
        return { credits: charged ?? output.estimate, estimated: charged === null, output };
      }
    },
  };
}

/**
 * Lets `limit` jobs through at once, the rest in the order they asked. Resolves with what gives the
 * turn back; rejects, leaving the line, when the job is cancelled first.
 */
function turns(limit: number): (ctx: RunContext) => Promise<() => void> {
  const line: (() => void)[] = [];
  let open = 0;
  const giveBack = () => {
    const next = line.shift();
    if (next) next();
    else open--;
  };
  return (ctx) =>
    new Promise((resolve, reject) => {
      ctx.signal.throwIfAborted();
      if (open < limit) {
        open++;
        resolve(giveBack);
        return;
      }
      const leave = () => {
        line.splice(line.indexOf(start), 1);
        reject(ctx.signal.reason);
      };
      const start = () => {
        ctx.signal.removeEventListener("abort", leave);
        ctx.waiting(undefined);
        resolve(giveBack);
      };
      line.push(start);
      ctx.signal.addEventListener("abort", leave, { once: true });
      ctx.waiting(`waiting for a voice request slot: ${limit} are open at once at most`);
    });
}

/** The text sent: one line of the script per line. */
function script(input: ElevenLabsInput): string {
  return input.lines.map((line) => line.trim()).join("\n");
}

function estimate(text: string, model: string): number {
  return Math.ceil([...text].length * (Object.hasOwn(RATES, model) ? (RATES[model] as number) : 1));
}

interface Limit {
  signal: AbortSignal;
  late(): string | undefined;
}

/** What a request that may be charged is counted with. */
interface Bill {
  estimate: number;
  spend: RunContext["spend"];
}

/** The credits the `character-cost` header reports; null when it reports none that can be read. */
function costOf(response: Response): number | null {
  const header = response.headers.get("character-cost");
  const cost = header === null || header === "" ? Number.NaN : Number(header);
  return Number.isFinite(cost) && cost >= 0 ? cost : null;
}

/** Errors of the TLS handshake that refuse the server's certificate, before anything is written. */
const BAD_CERTIFICATE = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

/**
 * Whether a `fetch` error proves the request was never written: the name was not found, the
 * connection was refused or the certificate was. Bun puts the code on the error, Node on its
 * cause, or on each of the causes when the name has several addresses.
 */
export function neverSent(error: unknown): boolean {
  const e = error as { code?: unknown; syscall?: unknown; cause?: unknown; errors?: unknown };
  if (typeof e !== "object" || e === null) return false;
  if (e.syscall === "getaddrinfo") return true;
  if (e.syscall === "connect" && e.code === "ECONNREFUSED") return true;
  if (typeof e.code === "string" && BAD_CERTIFICATE.has(e.code)) return true;
  if (Array.isArray(e.errors)) return e.errors.length > 0 && e.errors.every(neverSent);
  return neverSent(e.cause);
}

/** One request, following no redirect so the key goes nowhere else. */
async function call(
  url: string,
  key: string,
  limit: Limit,
  body?: object,
  bill?: Bill,
): Promise<Response> {
  let headers: Headers;
  try {
    // A key no header can carry throws here, with nothing sent.
    headers = new Headers({ "xi-api-key": key, "content-type": "application/json" });
  } catch {
    throw new Error("could not reach ElevenLabs");
  }
  limit.signal.throwIfAborted();
  // Journaled before it leaves: an engine that dies from here on keeps the count.
  bill?.spend(bill.estimate, true);
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: limit.signal,
    });
  } catch (e) {
    const unsent = neverSent(e);
    if (unsent) bill?.spend(0);
    // A speech request that was sent may be billed even with no answer.
    const charge = bill && !unsent ? "; it may already be charged" : "";
    const late = limit.late();
    if (!late) throw new Error(`could not reach ElevenLabs${charge}`);
    throw new Error(
      charge ? `${late}; nothing arrived to keep, but it may already be charged` : late,
    );
  }
  const cost = costOf(response);
  const refused = response.status >= 400 && response.status < 500;
  /** A 4xx with no charge header took nothing; after any other answer with no figure, who knows. */
  const nothing = refused && !response.headers.get("character-cost");
  try {
    if (cost !== null) bill?.spend(cost);
    else if (nothing) bill?.spend(0);
  } catch {
    // The estimate is journaled already, and what was paid for must still be read and kept.
  }
  if (!response.ok) {
    await response.body?.cancel();
    const hint =
      response.status === 401
        ? `: check ${ELEVENLABS_KEY} and the key's permissions`
        : response.status === 404
          ? `: check ${ELEVENLABS_VOICE}`
          : "";
    let charge = "";
    if (bill && cost === null && !nothing) charge = "; it may already be charged";
    if (bill && cost) charge = `; ElevenLabs charged ${cost} credits`;
    throw new Error(`ElevenLabs answered HTTP ${response.status}${hint}${charge}`);
  }
  return response;
}

async function json(response: Response, limit: Limit): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(
      limit.late() ?? `ElevenLabs answered HTTP ${response.status} with no readable JSON`,
    );
  }
}

/** Refuses a model the account does not list, cannot speak with, or cannot take this much text. */
function checkModel(list: unknown, model: string, text: string): void {
  const models = (Array.isArray(list) ? list : []) as Record<string, unknown>[];
  const found = models.find((m) => m?.model_id === model);
  if (!found || found.can_do_text_to_speech === false) {
    throw new Error(`model ${model} is not a text-to-speech model of this ElevenLabs account`);
  }
  const most = found.maximum_text_length_per_request;
  const length = [...text].length;
  if (typeof most === "number" && length > most) {
    throw new Error(`the script is ${length} characters and ${model} takes ${most} at most`);
  }
}

/** What a speech response sent, as far as it got. */
interface Arrived {
  /** The decoded audio; empty when none came. */
  audio: Buffer;
  /** The body, when all of it came and it is JSON. */
  body: Record<string, unknown> | undefined;
  /** Why the body is not whole and readable. */
  broken: string | undefined;
}

/** Reads the body chunk by chunk, so a response that breaks off still leaves what it sent. */
async function receive(response: Response, limit: Limit): Promise<Arrived> {
  const parts: Uint8Array[] = [];
  let broken: string | undefined;
  try {
    for await (const part of response.body ?? []) parts.push(part);
  } catch {
    broken = limit.late() ?? "the ElevenLabs response broke off";
  }
  const raw = Buffer.concat(parts).toString("utf8");
  let body: Record<string, unknown> | undefined;
  try {
    body = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
  } catch {
    broken ??= "ElevenLabs answered HTTP 200 with no readable JSON";
  }
  // From a body that cannot be parsed, the audio is still worth having, however much of it came.
  const sent = body ? body.audio_base64 : /"audio_base64"\s*:\s*"([A-Za-z0-9+/=]*)/.exec(raw)?.[1];
  return { audio: Buffer.from(typeof sent === "string" ? sent : "", "base64"), body, broken };
}

/** Whether these bytes start as an MP3 does: an ID3 tag or a frame's sync bits. */
function mp3(audio: Buffer): boolean {
  return (
    audio.subarray(0, 3).toString("latin1") === "ID3" ||
    (audio[0] === 0xff && ((audio[1] ?? 0) & 0xe0) === 0xe0)
  );
}

/** The disk's identity of the folder at `path`, which a rename keeps; undefined for no folder. */
function folderId(path: string): string | undefined {
  try {
    const stat = statSync(path, { bigint: true });
    return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined;
  } catch {
    return undefined;
  }
}

/** A folder to keep leftovers in. */
interface Place {
  /** How to name it. */
  folder: string;
  /** The path of a name in it, the folder's own for "". */
  into: (name: string) => string;
  /** Written readable by its owner only, as all the engine home holds of a take is. */
  owner?: boolean;
}

/**
 * Writes a file that must not be there yet. One left empty or half written, as a full disk leaves
 * it, is removed, so it blocks nothing; a file that was there, or that is whole, never is.
 */
function writeNew(write: Write, path: string, data: string | Uint8Array, mode?: number): void {
  const fd = openSync(path, "wx", mode);
  try {
    write(path, fd, data);
  } catch (e) {
    try {
      if (fstatSync(fd).size < Buffer.byteLength(data)) rmSync(path);
    } catch {
      // The write's own error is the one to tell.
    }
    throw e;
  } finally {
    closeSync(fd);
  }
}

/**
 * Keeps what arrived in the first of `places` that takes all of it, and says of it: paid audio is
 * not lost. `kept` is whether any of it is somewhere.
 */
function keepSomewhere(
  write: Write,
  places: Place[],
  arrived: Arrived,
  secrets: string[],
): { kept: boolean; said: string } {
  const files = worthKeeping(arrived, secrets);
  if (files.length === 0) return { kept: false, said: "nothing arrived that could be kept" };
  let why = "";
  /** Where the audio is, when it was written and the rest could not be. */
  let audioAt: string | undefined;
  for (const { folder, into, owner } of places) {
    let written = 0;
    try {
      mkdirSync(into(""), { recursive: true, ...(owner ? { mode: 0o700 } : {}) });
      for (const [name, data] of files) {
        writeNew(write, into(name), data, owner ? 0o600 : undefined);
        written++;
      }
      return { kept: true, said: `what arrived is kept in ${folder}` };
    } catch (failure) {
      const { code, message } = failure as NodeJS.ErrnoException;
      why = code ?? message;
      if (written > 0 && files[0]?.[0].startsWith("audio")) audioAt ??= folder;
    }
  }
  if (audioAt !== undefined) {
    return { kept: true, said: `the audio is kept in ${audioAt}, without its alignment (${why})` };
  }
  return { kept: false, said: `what arrived could not be kept (${why})` };
}

/**
 * The audio and the alignment that arrived, the audio first, and nothing else of the response. A
 * part that quotes the start of a secret is left out.
 */
function worthKeeping(arrived: Arrived, secrets: string[]): [string, string | Buffer][] {
  const quotes = (text: string) => secrets.some((secret) => text.includes(secret.slice(0, 8)));
  const files: [string, string | Buffer][] = [];
  const { audio, body } = arrived;
  if (audio.length > 0 && !quotes(audio.toString("latin1"))) {
    files.push([mp3(audio) ? "audio.mp3" : "audio.bin", audio]);
  }
  const { alignment, normalized_alignment } = body ?? {};
  if (alignment || normalized_alignment) {
    const text = JSON.stringify({ alignment, normalized_alignment }, null, 2);
    const spelled = [alignment, normalized_alignment].map((a) => {
      const characters = (a as { characters?: unknown } | null | undefined)?.characters;
      return Array.isArray(characters) ? characters.join("") : "";
    });
    if (![text, ...spelled].some(quotes)) files.push(["alignment.json", `${text}\n`]);
  }
  return files;
}

/** The take and its words from a response; a word is a run of characters with no space. */
function read(arrived: Arrived, text: string): { audio: Buffer; words: Word[] } {
  const { audio, body, broken } = arrived;
  if (broken) throw new Error(broken);
  if (audio.length === 0) throw new Error("ElevenLabs answered with no audio");
  if (!mp3(audio)) throw new Error("ElevenLabs answered with audio that is not an MP3");
  const { alignment } = body ?? {};

  const a = (alignment ?? {}) as Record<string, unknown>;
  const characters = a.characters;
  const starts = a.character_start_times_seconds;
  const ends = a.character_end_times_seconds;
  if (
    !Array.isArray(characters) ||
    !Array.isArray(starts) ||
    !Array.isArray(ends) ||
    characters.length === 0 ||
    starts.length !== characters.length ||
    ends.length !== characters.length
  ) {
    throw new Error("ElevenLabs answered with no alignment");
  }

  const words: Word[] = [];
  let word: Word | undefined;
  characters.forEach((c, i) => {
    const start: unknown = starts[i];
    const end: unknown = ends[i];
    if (typeof c !== "string" || !Number.isFinite(start) || !Number.isFinite(end)) {
      throw new Error("ElevenLabs answered with an alignment that cannot be read");
    }
    if (/^\s*$/.test(c)) {
      word = undefined;
      return;
    }
    if (!word) {
      word = { id: `w${words.length}`, text: "", start: start as number, end: end as number };
      words.push(word);
    }
    word.text += c;
    word.end = end as number;
  });
  const wanted = text.split(/\s+/).filter(Boolean);
  if (words.length !== wanted.length || words.some((w, i) => w.text !== wanted[i])) {
    throw new Error("ElevenLabs answered with an alignment that does not match the script");
  }
  // What is written must be what the film can read, such as a word that ends before it starts.
  return { audio, words: parseWords(words) };
}

/** Every key the input may hold, checked complete against `ElevenLabsInput`. */
const INPUT_KEYS: Record<keyof ElevenLabsInput, true> = {
  lines: true,
  model: true,
  film: true,
  out: true,
};

function parseInput(input: unknown): ElevenLabsInput {
  const i = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const unknown = Object.keys(i).filter((key) => !Object.hasOwn(INPUT_KEYS, key));
  if (unknown.length > 0) {
    throw new Error(`${ELEVENLABS_KIND} input: unknown key ${unknown.join(", ")}`);
  }
  const { lines, model, film, out } = i;
  const bad = [
    !(
      Array.isArray(lines) &&
      lines.length > 0 &&
      lines.every((line) => typeof line === "string" && line.trim() !== "")
    ) && "lines",
    !(typeof model === "string" && /^[a-z0-9_]+$/.test(model)) && "model",
    !(typeof film === "string" && film !== "") && "film",
    !(typeof out === "string" && out !== "") && "out",
  ].filter(Boolean);
  if (bad.length > 0) {
    throw new Error(`${ELEVENLABS_KIND} input: bad or missing ${bad.join(", ")}`);
  }
  return i as unknown as ElevenLabsInput;
}
