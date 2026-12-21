/**
 * The ElevenLabs voice runner: one request to the with-timestamps endpoint, giving the take
 * (`take.mp3`) and its words (`words.json`, the shape `parseWords` reads) in the job's folder. It
 * starts no process. The key and voice id are read fresh for each job (`secrets.ts`) and go only
 * into the request: every error is written here, never passed on from `fetch` or the server, since
 * either may quote the URL, a header or part of a key. A folder that already holds a take is
 * refused, so a paid take is never written over (D66).
 *
 * API: https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps and
 * https://elevenlabs.io/docs/api-reference/models/list
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Word } from "../cues/index.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";
import { readSecrets } from "./secrets.ts";

export const ELEVENLABS_KIND = "voice-elevenlabs";
export const ELEVENLABS_PROVIDER = "elevenlabs";
export const ELEVENLABS_KEY = "ELEVENLABS_API_KEY";
export const ELEVENLABS_VOICE = "ELEVENLABS_VOICE_ID";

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
  /** The folder the take and the words go to. */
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
  /** Where the key, the voice id and `FRAMEVISE_HOME` are read from. */
  env?: NodeJS.ProcessEnv;
}

export function elevenLabsRunner(options: ElevenLabsOptions = {}): Runner {
  const api = options.api ?? API;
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
      const held = [take, words].find((path) => existsSync(path));
      if (held) throw new Error(`${held} already holds a take: give this one another folder`);

      const [key, voice] = readSecrets([ELEVENLABS_KEY, ELEVENLABS_VOICE], options.env) as [
        string,
        string,
      ];
      if (!/^[A-Za-z0-9_-]+$/.test(voice)) {
        throw new Error(`${ELEVENLABS_VOICE} is not a voice id: set it again`);
      }
      const request = (path: string, body?: object) => call(`${api}${path}`, key, ctx.signal, body);

      await checkModel(await request("/v1/models"), input.model, text);
      const response = await request(
        `/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`,
        { text, model_id: input.model },
      );
      const spoken = read(await json(response), text);
      ctx.signal.throwIfAborted();

      mkdirSync(folder, { recursive: true });
      writeFileSync(take, spoken.audio, { flag: "wx" });
      writeFileSync(words, `${JSON.stringify(spoken.words, null, 2)}\n`, { flag: "wx" });

      const header = response.headers.get("character-cost");
      const cost = header === null || header === "" ? Number.NaN : Number(header);
      const charged = Number.isFinite(cost) && cost >= 0 ? cost : null;
      const output: ElevenLabsOutput = {
        take,
        words,
        model: input.model,
        characters: [...text].length,
        estimate: estimate(text, input.model),
        charged,
      };
      return { credits: charged ?? output.estimate, output };
    },
  };
}

/** The text sent: one line of the script per line. */
function script(input: ElevenLabsInput): string {
  return input.lines.map((line) => line.trim()).join("\n");
}

function estimate(text: string, model: string): number {
  return Math.ceil([...text].length * (Object.hasOwn(RATES, model) ? (RATES[model] as number) : 1));
}

/** One request, following no redirect so the key goes nowhere else. */
async function call(
  url: string,
  key: string,
  signal: AbortSignal,
  body?: object,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal,
    });
  } catch {
    throw new Error("could not reach ElevenLabs");
  }
  if (!response.ok) {
    await response.body?.cancel();
    const hint =
      response.status === 401
        ? `: check ${ELEVENLABS_KEY} and the key's permissions`
        : response.status === 404
          ? `: check ${ELEVENLABS_VOICE}`
          : "";
    throw new Error(`ElevenLabs answered HTTP ${response.status}${hint}`);
  }
  return response;
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(`ElevenLabs answered HTTP ${response.status} with no readable JSON`);
  }
}

/** Refuses a model the account does not list, cannot speak with, or cannot take this much text. */
async function checkModel(response: Response, model: string, text: string): Promise<void> {
  const list = await json(response);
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

/** The take and its words from a response body; a word is a run of characters with no space. */
function read(body: unknown, text: string): { audio: Buffer; words: Word[] } {
  const { audio_base64, alignment } = (body ?? {}) as Record<string, unknown>;
  const audio = Buffer.from(typeof audio_base64 === "string" ? audio_base64 : "", "base64");
  if (audio.length === 0) throw new Error("ElevenLabs answered with no audio");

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
  return { audio, words };
}

/** Every key the input may hold, checked complete against `ElevenLabsInput`. */
const INPUT_KEYS: Record<keyof ElevenLabsInput, true> = { lines: true, model: true, out: true };

function parseInput(input: unknown): ElevenLabsInput {
  const i = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const unknown = Object.keys(i).filter((key) => !Object.hasOwn(INPUT_KEYS, key));
  if (unknown.length > 0) {
    throw new Error(`${ELEVENLABS_KIND} input: unknown key ${unknown.join(", ")}`);
  }
  const { lines, model, out } = i;
  const bad = [
    !(
      Array.isArray(lines) &&
      lines.length > 0 &&
      lines.every((line) => typeof line === "string" && line.trim() !== "")
    ) && "lines",
    !(typeof model === "string" && /^[a-z0-9_]+$/.test(model)) && "model",
    !(typeof out === "string" && out !== "") && "out",
  ].filter(Boolean);
  if (bad.length > 0) {
    throw new Error(`${ELEVENLABS_KIND} input: bad or missing ${bad.join(", ")}`);
  }
  return i as unknown as ElevenLabsInput;
}
