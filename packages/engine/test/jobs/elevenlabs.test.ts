/**
 * The ElevenLabs voice runner through the scheduler, against a fake local server: no test reaches
 * ElevenLabs or reads a real key.
 */
import assert from "node:assert/strict";
import { spawn as spawnEngine } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, mock, type TestContext, test } from "node:test";
import type { Job } from "@framevise/spec";
import { parseWords } from "../../src/cues/index.ts";
import { neverSent, REQUESTS_AT_ONCE } from "../../src/jobs/elevenlabs.ts";
import {
  createScheduler,
  ELEVENLABS_KIND,
  type ElevenLabsOutput,
  elevenLabsRunner,
  type Runner,
  SECRETS_FILE,
  type Spawn,
} from "../../src/jobs/index.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { waitMs } from "../helpers/spawning.ts";
import { tempJournal } from "../journal/adapters.ts";
import { FAKES, IDLE, recording, SPAWNS } from "./helpers.ts";

const KEY = "sk_FAKEKEY0123456789abcdef";
const VOICE = "Vq7FakeVoiceId99XyZ";
const FILM = "screencast";
const LINES = ["Debounce your search box.", "It waits, then asks once."];
const AUDIO = Buffer.from("ID3 fake take");
/** A cap no case here reaches: without one nothing is sent. */
const ROOMY = 100_000;

interface Seen {
  method: string;
  url: string;
  key: string;
  body: string;
}

type Speak = (text: string, res: ServerResponse) => void;

const send = (res: ServerResponse, status: number, body: unknown, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

/** A character every 0.1 s, each lasting 0.1 s. */
function alignment(text: string) {
  const characters = [...text];
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => i / 10),
    character_end_times_seconds: characters.map((_, i) => (i + 1) / 10),
  };
}

const spoken: Speak = (text, res) =>
  send(
    res,
    200,
    { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) },
    { "character-cost": "21" },
  );

/** Answers with this charge, once the first `together` takes are all asked for. */
const costing = (cost: string, together = 1): Speak => {
  const asked: (() => void)[] = [];
  let enough = together;
  return (text, res) => {
    const body = { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) };
    asked.push(() => send(res, 200, body, { "character-cost": cost }));
    if (asked.length < enough) return;
    enough = 1;
    for (const answer of asked.splice(0)) answer();
  };
};

/** Sends the headers and the whole audio, then leaves the body unfinished. */
const half = (res: ServerResponse) => {
  res.writeHead(200, { "character-cost": "21" });
  res.write(`{"audio_base64":"${AUDIO.toString("base64")}",`);
};

/** Something a test waits for, and what says it has come. */
function signal() {
  let fire = () => {};
  const fired = new Promise<void>((done) => {
    fire = done;
  });
  return { fire, fired };
}

/**
 * What the engine has had of the server's answers, and its time limit for a request, which here is
 * over when the test says so.
 */
function wire(t: TestContext) {
  const [headers, part] = [signal(), signal()];
  const limits: AbortController[] = [];
  const limit = mock.method(AbortSignal, "timeout", () => {
    const own = new AbortController();
    limits.push(own);
    return own.signal;
  });
  const real = globalThis.fetch;
  const asking = mock.method(globalThis, "fetch", async (...asked: Parameters<typeof fetch>) => {
    const answer = await real(...asked);
    setImmediate(headers.fire);
    const body = answer.body as unknown as AsyncIterable<Uint8Array>;
    if (!String(asked[0]).includes("text-to-speech") || !body) return answer;
    async function* parts() {
      for await (const one of body) {
        yield one;
        // It asks for the next, so it has kept this one.
        part.fire();
      }
    }
    Object.defineProperty(answer, "body", { value: parts() });
    return answer;
  });
  t.after(() => {
    limit.mock.restore();
    asking.mock.restore();
  });
  return {
    /** The first answer's headers are here. */
    headers: headers.fired,
    /** The engine has read the first part of a speech answer. */
    part: part.fired,
    timeOut() {
      for (const own of limits) own.abort(new DOMException("too late", "TimeoutError"));
    },
  };
}

/** A scheduler with the voice runner pointed at a fake server, and a temporary engine home. */
async function setup(
  t: TestContext,
  options: {
    speak?: Speak;
    env?: NodeJS.ProcessEnv;
    cap?: number;
    runners?: Runner[];
    spawn?: Spawn;
    models?: (res: ServerResponse, server: Server) => void;
    timeoutMs?: number;
    /** The engine's journal, wrapped so a test can make it refuse a write. */
    wrap?: (journal: Journal) => Journal;
    recheckMs?: number;
    /** How the runner writes a file; a test fails it as a full disk would. */
    write?: (path: string, fd: number, data: string | Uint8Array) => void;
  } = {},
) {
  const seen: Seen[] = [];
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({
      method: req.method ?? "",
      url: req.url ?? "",
      key: String(req.headers["xi-api-key"]),
      body,
    });
    if (req.url === "/v1/models" && options.models) options.models(res, server);
    else if (req.url === "/v1/models") {
      send(res, 200, [
        {
          model_id: "eleven_v4",
          can_do_text_to_speech: true,
          maximum_text_length_per_request: 100,
        },
        { model_id: "eleven_sts", can_do_text_to_speech: false },
      ]);
    } else (options.speak ?? spoken)(JSON.parse(body).text, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };

  const dir = mkdtempSync(join(tmpdir(), "fv-voice-"));
  const home = join(dir, "home");
  mkdirSync(home);
  const env = options.env ?? { ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: VOICE };
  const journalFile = tempJournal();
  const journal = openJournal(journalFile.path);
  const logs: string[] = [];
  const rec = recording(options.spawn ?? (SPAWNS[0]?.spawn as Spawn));
  const scheduler = createScheduler({
    journal: options.wrap?.(journal) ?? journal,
    runners: [
      elevenLabsRunner({
        api: `http://127.0.0.1:${port}`,
        env: { FRAMEVISE_HOME: home, ...env },
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.write ? { write: options.write } : {}),
      }),
      ...(options.runners ?? []),
    ],
    machine: { memBudgetGb: 11 },
    spawn: rec.spawn,
    headroom: { ...IDLE, ...(options.recheckMs ? { recheckMs: options.recheckMs } : {}) },
    log: (m) => logs.push(m),
    creditCaps: () => ({ elevenlabs: options.cap ?? ROOMY }),
  });
  const out = join(dir, "film", "take-1");
  mkdirSync(join(dir, "film"));
  t.after(async () => {
    await scheduler.close();
    journal.close();
    journalFile.cleanup();
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const speak = (input: object = {}) =>
    scheduler.submit({
      film: FILM,
      kind: ELEVENLABS_KIND,
      input: { lines: LINES, model: "eleven_v4", film: join(dir, "film"), out, ...input },
    });
  const api = `http://127.0.0.1:${port}`;
  return { api, dir, home, out, seen, journal, journalFile, logs, rec, scheduler, speak };
}

/** Every file under `dir`, as one string. */
function everything(dir: string): string {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((f) => statSync(f).isFile())
    .map((f) => `${f}\n${readFileSync(f, "latin1")}`)
    .join("\n");
}

/** Fails when `text` holds the fake key or voice id, or their first characters. */
function assertNoSecret(text: string): void {
  for (const part of [KEY.slice(3, 9), VOICE.slice(0, 6)]) {
    assert.ok(!text.includes(part), `found "${part}" in: ${text.slice(0, 200)}`);
  }
}

describe("voice-elevenlabs", () => {
  test("asks and writes nothing for a folder that leads out of the film", async (t) => {
    const s = await setup(t);
    const away = join(s.dir, "outside");
    mkdirSync(away);
    symlinkSync(away, join(s.dir, "film", "voice"));
    for (const out of [join(s.dir, "film", "voice", "take-1"), away, join(s.dir, "film")]) {
      const { job } = await s.speak({ out }).done;
      assert.equal(job.status, "failed", out);
      assert.match(job.reason ?? "", /is a link|in the film folder/);
    }
    assert.deepEqual(readdirSync(away), []);
    assert.equal(s.seen.length, 0, "nothing was asked, so nothing is charged");
  });

  test("keeps paid audio in the engine home when a link arrives while it is asked for", async (t) => {
    const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
      speak: (text, res) => {
        rmSync(join(s.dir, "film", "voice"), { recursive: true });
        mkdirSync(join(s.dir, "outside"));
        symlinkSync(join(s.dir, "outside"), join(s.dir, "film", "voice"));
        spoken(text, res);
      },
    });
    mkdirSync(join(s.dir, "film", "voice"), { recursive: true });
    const handle = s.speak({ out: join(s.dir, "film", "voice", "take-1") });
    const { job } = await handle.done;
    const kept = join(s.home, "failed-voice", handle.id);
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /voice is a link; .*: remove the link; /);
    assert.ok(job.reason?.includes(`what arrived is kept in ${kept};`), job.reason);
    assert.deepEqual(readFileSync(join(kept, "audio.mp3")), AUDIO);
    assert.deepEqual(readdirSync(join(s.dir, "outside")), []);
  });

  test("gives the take and one word per script word, in order", async (t) => {
    const s = await setup(t);
    const { job, output } = await s.speak().done;
    assert.equal(job.status, "done", job.reason);
    const o = output as ElevenLabsOutput;
    assert.deepEqual(readFileSync(o.take), AUDIO);
    const words = parseWords(JSON.parse(readFileSync(o.words, "utf8")));
    assert.deepEqual(
      words.map((w) => w.text),
      LINES.join(" ").split(" "),
    );
    // "your" is characters 9 to 12; "It" starts the second line, after the newline.
    assert.deepEqual(words[1], { id: "w1", text: "your", start: 0.9, end: 1.3 });
    assert.equal(words[4]?.start, 2.6);
    assert.deepEqual(
      s.seen.map((r) => [r.method, r.url, r.key]),
      [
        ["GET", "/v1/models", KEY],
        ["POST", `/v1/text-to-speech/${VOICE}/with-timestamps?output_format=mp3_44100_128`, KEY],
      ],
    );
    assert.deepEqual(JSON.parse(s.seen[1]?.body ?? ""), {
      text: LINES.join("\n"),
      model_id: "eleven_v4",
    });
    // 51 characters at 0.48, beside the 21 the header charged.
    assert.deepEqual([o.characters, o.estimate, o.charged, job.credits], [51, 25, 21, 21]);
  });

  test("records the estimate when no charge is reported", async (t) => {
    const s = await setup(t, {
      speak: (text, res) =>
        send(res, 200, {
          audio_base64: AUDIO.toString("base64"),
          alignment: alignment(text),
        }),
    });
    const { job, output } = await s.speak().done;
    assert.equal((output as ElevenLabsOutput).charged, null);
    assert.deepEqual([job.credits, job.estimated], [25, true]);
  });

  const whole = AUDIO.toString("base64");
  const mismatch = alignment("Something else.");
  const backwards = alignment(LINES.join("\n"));
  // The end of "your", the second word.
  backwards.character_end_times_seconds[12] = 0;
  /** What comes back with HTTP 200, the reason given and the files kept. */
  const unusable: [string, string | object, RegExp, Record<string, Buffer | object>][] = [
    [
      "no audio",
      { alignment: mismatch },
      /with no audio/,
      { "alignment.json": { alignment: mismatch } },
    ],
    [
      "no alignment",
      { audio_base64: whole, alignment: null },
      /no alignment/,
      { "audio.mp3": AUDIO },
    ],
    [
      "an alignment of other text",
      { audio_base64: whole, alignment: mismatch },
      /does not match the script/,
      { "audio.mp3": AUDIO, "alignment.json": { alignment: mismatch } },
    ],
    [
      "audio that is no MP3",
      { audio_base64: "aGk=", alignment: mismatch },
      /not an MP3/,
      { "audio.bin": Buffer.from("hi"), "alignment.json": { alignment: mismatch } },
    ],
    [
      "a word that ends before it starts",
      { audio_base64: whole, alignment: backwards },
      /word 1 \("w1"\) needs finite start and end/,
      { "audio.mp3": AUDIO, "alignment.json": { alignment: backwards } },
    ],
    [
      "a body that is not whole JSON",
      `{"audio_base64":"${whole}","alignment":{"chara`,
      /no readable JSON/,
      { "audio.mp3": AUDIO },
    ],
  ];
  for (const [name, body, reason, files] of unusable) {
    for (const cost of ["21", undefined]) {
      test(`keeps what came with ${name}, ${cost ? "charged" : "no cost header"}`, async (t) => {
        const s = await setup(t, {
          speak: (_, res) => {
            res.writeHead(200, cost ? { "character-cost": cost } : {});
            res.end(typeof body === "string" ? body : JSON.stringify(body));
          },
        });
        const handle = s.speak();
        const { job } = await handle.done;
        const failed = `${s.out}.failed-${handle.id}`;
        assert.equal(job.status, "failed");
        assert.match(job.reason ?? "", reason);
        assert.ok(job.reason?.includes(`kept in ${failed};`), job.reason);
        assert.match(
          job.reason ?? "",
          cost ? /charged 21 credits$/ : /may already be charged \(an estimated 25 credits/,
        );
        assert.ok(!existsSync(s.out));
        assert.deepEqual(readdirSync(failed).sort(), Object.keys(files).sort());
        for (const [file, want] of Object.entries(files)) {
          const got = readFileSync(join(failed, file));
          if (Buffer.isBuffer(want)) assert.deepEqual(got, want);
          else assert.deepEqual(JSON.parse(got.toString()), want);
        }
        assert.equal(s.seen.filter((r) => r.method === "POST").length, 1, "never retried");
      });
    }
  }

  test("says so when a 200 brings nothing to keep", async (t) => {
    const s = await setup(t, { speak: (_, res) => send(res, 200, {}) });
    const { job } = await s.speak().done;
    assert.match(job.reason ?? "", /no audio; nothing arrived that could be kept/);
    assert.deepEqual(readdirSync(join(s.dir, "film")), []);
  });

  test("keeps the audio of a response that breaks off", async (t) => {
    const { part } = wire(t);
    const s = await setup(t, {
      speak: (_, res) => {
        half(res);
        void part.then(() => res.destroy());
      },
    });
    const handle = s.speak();
    const { job } = await handle.done;
    assert.match(job.reason ?? "", /broke off; what arrived is kept in .*charged 21 credits/);
    assert.deepEqual(readFileSync(join(`${s.out}.failed-${handle.id}`, "audio.mp3")), AUDIO);
  });

  test("keeps the audio of a job cancelled while the response arrives", async (t) => {
    const { part } = wire(t);
    const s = await setup(t, { speak: (_, res) => half(res) });
    const handle = s.speak();
    await part;
    handle.cancel();
    assert.equal((await handle.done).job.status, "cancelled");
    assert.deepEqual(readFileSync(join(`${s.out}.failed-${handle.id}`, "audio.mp3")), AUDIO);
  });

  test("a cancelled job stops the request", async (t) => {
    let held = () => {};
    let dropped = () => {};
    const asked = new Promise<void>((done) => {
      held = done;
    });
    const closed = new Promise<void>((done) => {
      dropped = done;
    });
    const s = await setup(t, {
      speak: (_, res) => {
        res.on("close", () => dropped());
        held();
      },
    });
    const handle = s.speak();
    await asked;
    handle.cancel();
    const { job } = await handle.done;
    await closed;
    assert.equal(job.status, "cancelled");
    assert.ok(!existsSync(s.out));
  });

  test("times out a models request that never answers", async (t) => {
    const { timeOut } = wire(t);
    const s = await setup(t, { models: timeOut, timeoutMs: 200 });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.equal(job.reason, "ElevenLabs timed out after 0.2 s");
    assert.equal(s.seen.length, 1);
  });

  test("times out a models body that stops", async (t) => {
    const { headers, timeOut } = wire(t);
    const s = await setup(t, { models: (res) => res.write("["), timeoutMs: 200 });
    void headers.then(timeOut);
    assert.equal((await s.speak().done).job.reason, "ElevenLabs timed out after 0.2 s");
  });

  test("times out a speech request with no answer, asking once", async (t) => {
    const { timeOut } = wire(t);
    const s = await setup(t, { speak: timeOut, timeoutMs: 200 });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.match(
      job.reason ?? "",
      /timed out after 0.2 s; nothing arrived.*may already be charged/,
    );
    assert.equal(s.seen.filter((r) => r.method === "POST").length, 1);
  });

  test("keeps the audio of a response that times out", async (t) => {
    const { part, timeOut } = wire(t);
    const s = await setup(t, { speak: (_, res) => half(res), timeoutMs: 200 });
    void part.then(timeOut);
    const handle = s.speak();
    const { job } = await handle.done;
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /timed out after 0.2 s; what arrived is kept in .*21 credits/);
    assert.deepEqual(readFileSync(join(`${s.out}.failed-${handle.id}`, "audio.mp3")), AUDIO);
  });

  test("refuses an estimate over the cap before any request", async (t) => {
    const s = await setup(t, { cap: 24 });
    const { job } = await s.speak().done;
    assert.equal(job.status, "refused");
    assert.match(job.reason ?? "", /needs 25 elevenlabs credits/);
    assert.deepEqual(s.seen, []);
  });

  for (const model of ["eleven_nope", "eleven_sts"]) {
    test(`refuses ${model}, which the account cannot speak with`, async (t) => {
      const s = await setup(t);
      const { job } = await s.speak({ model }).done;
      assert.match(job.reason ?? "", new RegExp(`model ${model} is not`));
      assert.equal(s.seen.length, 1);
    });
  }

  test("refuses a script longer than the model takes", async (t) => {
    const s = await setup(t);
    const { job } = await s.speak({ lines: ["word ".repeat(30)] }).done;
    assert.match(job.reason ?? "", /takes 100 at most/);
    assert.equal(s.seen.length, 1);
  });

  test("never writes over a take, and asks nothing", async (t) => {
    const s = await setup(t);
    await s.speak().done;
    const { job } = await s.speak().done;
    assert.match(job.reason ?? "", /already holds a take/);
    assert.equal(s.seen.length, 2);
  });

  test("refuses input it does not read", async (t) => {
    const s = await setup(t);
    assert.throws(() => s.speak({ lines: [] }), /bad or missing lines/);
    assert.throws(() => s.speak({ lines: ["  "] }), /bad or missing lines/);
    assert.throws(() => s.speak({ voice: "x" }), /unknown key voice/);
    assert.throws(() => s.speak({ model: "../x" }), /bad or missing model/);
  });
});

describe("voice-elevenlabs secrets", () => {
  const file = (home: string, mode: number, text: string) => {
    const path = join(home, SECRETS_FILE);
    writeFileSync(path, text);
    chmodSync(path, mode);
  };

  test("reads the private file fresh for each job, after the environment", async (t) => {
    const s = await setup(t, { env: { ELEVENLABS_VOICE_ID: VOICE } });
    file(s.home, 0o600, `# mine\nELEVENLABS_API_KEY="${KEY}"\nELEVENLABS_VOICE_ID=other\n`);
    assert.equal((await s.speak().done).job.status, "done");
    assert.equal(s.seen[1]?.key, KEY);
    assert.ok(s.seen[1]?.url.includes(VOICE));
    file(s.home, 0o600, "ELEVENLABS_API_KEY=second\n");
    await s.speak({ out: join(s.dir, "film", "take-2") }).done;
    assert.equal(s.seen[3]?.key, "second");
  });

  test("names what to set when the key is missing", async (t) => {
    const s = await setup(t, { env: {} });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /ELEVENLABS_API_KEY is not set.*secrets\.env \(chmod 600\)/);
    assert.deepEqual(s.seen, []);
  });

  for (const mode of [0o644, 0o640, 0o604]) {
    test(`refuses a file of mode ${mode.toString(8)}`, async (t) => {
      const s = await setup(t, { env: {} });
      file(s.home, mode, `ELEVENLABS_API_KEY=${KEY}\nELEVENLABS_VOICE_ID=${VOICE}\n`);
      const { job } = await s.speak().done;
      assert.match(job.reason ?? "", /run chmod 600/);
      assertNoSecret(job.reason ?? "");
      assert.deepEqual(s.seen, []);
    });
  }

  /** A server that quotes the secrets back in every way it could. */
  const echo = `${KEY} ${VOICE}`;
  const failures: [string, Speak | undefined, NodeJS.ProcessEnv | undefined][] = [
    ["success", undefined, undefined],
    ["HTTP 401", (_, res) => send(res, 401, { detail: { message: echo } }), undefined],
    ["HTTP 404", (_, res) => send(res, 404, { detail: echo }), undefined],
    ["a body that is not JSON", (_, res) => res.end(echo), undefined],
    [
      "a 200 that quotes them as audio and alignment",
      (_, res) =>
        send(res, 200, {
          audio_base64: Buffer.from(`ID3 ${echo}`).toString("base64"),
          alignment: alignment(echo),
          request_headers: { "xi-api-key": KEY },
        }),
      undefined,
    ],
    [
      "a 200 with a usable part and the secrets elsewhere",
      (_, res) =>
        send(res, 200, {
          audio_base64: AUDIO.toString("base64"),
          voice_id: VOICE,
          request_headers: { "xi-api-key": KEY },
        }),
      undefined,
    ],
    [
      "a redirect",
      (_, res) => res.writeHead(307, { location: `/${VOICE}/${KEY}` }).end(),
      undefined,
    ],
    ["a dropped connection", (_, res) => res.destroy(), undefined],
    [
      "a key no header can carry",
      undefined,
      { ELEVENLABS_API_KEY: `${KEY}\nx`, ELEVENLABS_VOICE_ID: VOICE },
    ],
    [
      "a voice id that is no id",
      undefined,
      { ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: `${VOICE}/..` },
    ],
  ];
  for (const [name, speak, env] of failures) {
    test(`keeps the key and voice id out of everything on ${name}`, async (t) => {
      const printed: string[] = [];
      for (const method of ["log", "warn", "error"] as const) {
        t.mock.method(console, method, (...args: unknown[]) => printed.push(args.join(" ")));
      }
      const s = await setup(t, { ...(speak ? { speak } : {}), ...(env ? { env } : {}) });
      const result = await s.speak().done;
      assert.equal(result.job.status, name === "success" ? "done" : "failed", result.job.reason);
      assertNoSecret(JSON.stringify([result, s.journal.jobs(FILM), s.logs, printed]));
      // The journal's own files, and the film folder where a manifest and the take would sit.
      assertNoSecret(everything(join(s.journalFile.path, "..")));
      assertNoSecret(everything(s.dir));
      assert.equal(s.rec.runs.length, 0, "the runner starts no process");
    });
  }

  test("hands a later job's process neither, when they come from the file", async (t) => {
    const env: Runner = {
      kind: "fake.env",
      resources: () => ({ memGb: 0, gpu: "none" }),
      async run(_, ctx) {
        const lines: string[] = [];
        await ctx.exec([process.execPath, "-e", "console.log(JSON.stringify(process.env))"], {
          onLine: (line) => lines.push(line),
        });
        return { credits: 0, output: lines.join("") };
      },
    };
    const s = await setup(t, { env: {}, runners: [env] });
    file(s.home, 0o600, `ELEVENLABS_API_KEY=${KEY}\nELEVENLABS_VOICE_ID=${VOICE}\n`);
    assert.equal((await s.speak().done).job.status, "done");
    const { output } = await s.scheduler.submit({ film: FILM, kind: "fake.env", input: {} }).done;
    assert.match(String(output), /PATH/);
    assertNoSecret(String(output));
  });
});

/** A promise and the call that settles it. */
/** What a job's record says it was charged: its credits, and whether they are the estimate. */
const charge = (job: { credits?: number | undefined; estimated?: boolean | undefined }) => [
  job.credits,
  job.estimated ?? false,
];

describe("voice-elevenlabs beside other jobs", () => {
  for (const where of ["models", "speech"] as const) {
    test(`lets local jobs run while its ${where} request waits`, async (t) => {
      const asked = signal();
      let answer = () => {};
      const hold = (release: () => void) => {
        answer = release;
        asked.fire();
      };
      const s = await setup(t, {
        runners: [FAKES.heavy, FAKES.big],
        ...(where === "models"
          ? { models: (res) => hold(() => send(res, 500, {})) }
          : { speak: (text, res) => hold(() => spoken(text, res)) }),
      });
      const voice = s.speak();
      let ended = false;
      void voice.done.then(() => {
        ended = true;
      });
      await asked.fired;
      for (const kind of ["fake.heavy", "fake.big"]) {
        const local = s.scheduler.submit({ film: FILM, kind, input: { label: kind, ms: 20 } });
        assert.equal((await local.done).job.status, "done");
      }
      assert.equal(ended, false, "the voice job still waits");
      answer();
      await voice.done;
    });
  }
});

describe("voice-elevenlabs credits", () => {
  test("journals the estimate before the request, then the figure", async (t) => {
    const asked = signal();
    let answer = () => {};
    const s = await setup(t, {
      speak: (text, res) => {
        answer = () => spoken(text, res);
        asked.fire();
      },
    });
    const handle = s.speak();
    await asked.fired;
    const [underWay] = s.journal.jobs(FILM);
    assert.equal(underWay?.status, "running");
    assert.deepEqual(charge(underWay ?? {}), [25, true]);
    answer();
    assert.deepEqual(charge((await handle.done).job), [21, false]);
  });

  test("still keeps the take when the figure cannot be journaled", async (t) => {
    const s = await setup(t);
    const env = { FRAMEVISE_HOME: s.home, ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: VOICE };
    const input = { lines: LINES, model: "eleven_v4", film: join(s.dir, "film"), out: s.out };
    const result = await elevenLabsRunner({ api: s.api, env }).run(input, {
      job: "j1",
      film: FILM,
      signal: new AbortController().signal,
      exec: () => Promise.reject(new Error("no process")),
      hold: () => Promise.reject(new Error("no turn")),
      port: () => Promise.reject(new Error("no port")),
      progress: () => {},
      waiting: () => {},
      spend: (_, estimated) => {
        if (!estimated) throw new Error("the disk is full");
      },
    });
    assert.equal(result.credits, 21);
    assert.deepEqual(readFileSync(join(s.out, "take.mp3")), AUDIO);
  });

  test("two requests at once cannot pass the cap together", async (t) => {
    const asked = signal();
    let answer = () => {};
    const s = await setup(t, {
      cap: 49,
      speak: (text, res) => {
        answer = () => spoken(text, res);
        asked.fire();
      },
    });
    const first = s.speak();
    const second = s.speak({ out: join(s.dir, "film", "take-2") });
    assert.equal((await second.done).job.status, "refused");
    await asked.fired;
    answer();
    assert.equal((await first.done).job.status, "done");
  });

  test("a charged failure brings the next request over the cap", async (t) => {
    const s = await setup(t, {
      cap: 45,
      speak: (_, res) => send(res, 200, {}, { "character-cost": "21" }),
    });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.deepEqual(charge(job), [21, false]);
    const next = (await s.speak().done).job;
    assert.equal(next.status, "refused");
    assert.match(next.reason ?? "", /needs 25 elevenlabs credits, 24 of 45 left/);
    assert.equal(s.seen.filter((r) => r.method === "POST").length, 1);
  });

  test("counts a retried take once for each request: the figure, not the estimate", async (t) => {
    let calls = 0;
    const s = await setup(t, {
      cap: 46,
      speak: (text, res) => (calls++ ? spoken(text, res) : void send(res, 500, {}, cost("21"))),
    });
    assert.deepEqual(charge((await s.speak().done).job), [21, false]);
    const retry = (await s.speak().done).job;
    assert.equal(retry.status, "done", retry.reason);
  });

  test("counts both when a take and its retry may both have been charged", async (t) => {
    const s = await setup(t, { cap: 74, speak: (_, res) => res.destroy() });
    for (const _ of [1, 2]) assert.deepEqual(charge((await s.speak().done).job), [25, true]);
    assert.match((await s.speak().done).job.reason ?? "", /24 of 74 left/);
  });

  const cost = (credits: string) => ({ "character-cost": credits });
  const answers = (status: number, headers = {}): Speak => {
    return (_, res) => void send(res, status, {}, headers);
  };
  /** How a speech request ends, and what is counted then: credits, and whether an estimate. */
  const ends: [string, Speak, number, boolean, late?: "asked" | "part"][] = [
    ["a connection dropped before any header", (_, res) => void res.destroy(), 25, true],
    ["no header in time", () => {}, 25, true, "asked"],
    ["a redirect", (_, res) => void res.writeHead(307, { location: "/x" }).end(), 25, true],
    ["a 400 with no charge", answers(400), 0, false],
    ["a 401 with no charge", answers(401), 0, false],
    ["a 422 with a charge", answers(422, cost("5")), 5, false],
    ["a 400 with a charge that cannot be read", answers(400, cost("many")), 25, true],
    ["a 500 with no charge", answers(500), 25, true],
    ["a 502 with a charge", answers(502, cost("5")), 5, false],
    ["a 200 with no header that breaks off", (_, res) => void res.end("{"), 25, true],
    ["a 200 charged that stops in its body", (_, res) => half(res), 21, false, "part"],
  ];
  for (const [name, speak, credits, estimated, late] of ends) {
    test(`counts ${credits} on ${name}`, async (t) => {
      const { part, timeOut } = wire(t);
      const s = await setup(t, {
        speak: (text, res) => {
          speak(text, res);
          if (late === "asked") timeOut();
        },
      });
      if (late === "part") void part.then(timeOut);
      const { job } = await s.speak().done;
      assert.equal(job.status, "failed");
      assert.deepEqual(charge(job), [credits, estimated]);
      assert.deepEqual(s.journal.jobs(FILM), [job]);
    });
  }

  for (const [when, speak, credits, estimated] of [
    ["before any header", () => {}, 25, true],
    ["in the body", (_: string, res: ServerResponse) => half(res), 21, false],
  ] as const) {
    for (const how of ["cancel", "close"] as const) {
      test(`counts ${credits} on a ${how} ${when}`, async (t) => {
        const asked = signal();
        const { part } = wire(t);
        const s = await setup(t, {
          speak: (text, res) => {
            speak(text, res);
            asked.fire();
          },
        });
        const handle = s.speak();
        await (estimated ? asked.fired : part);
        if (how === "cancel") handle.cancel();
        else await s.scheduler.close();
        const { job } = await handle.done;
        assert.equal(job.status, "cancelled");
        assert.deepEqual(charge(job), [credits, estimated]);
      });
    }
  }

  test("counts nothing when it ends before the speech request", async (t) => {
    const asked = signal();
    const s = await setup(t, { models: () => asked.fire() });
    const handle = s.speak();
    await asked.fired;
    handle.cancel();
    assert.equal((await handle.done).job.credits, undefined);
    const bare = await setup(t, { env: {} });
    assert.equal((await bare.speak().done).job.credits, undefined);
  });

  test("counts 0 for a key no header can carry", async (t) => {
    const env = { ELEVENLABS_API_KEY: `${KEY}\nx`, ELEVENLABS_VOICE_ID: VOICE };
    const s = await setup(t, { env });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.equal(job.credits, undefined);
  });

  test("counts 0 when the speech request is refused a connection", async (t) => {
    const s = await setup(t, {
      models: (res, server) => {
        server.close();
        res.setHeader("connection", "close");
        send(res, 200, [{ model_id: "eleven_v4" }]);
      },
    });
    const { job } = await s.speak().done;
    assert.equal(job.reason, "could not reach ElevenLabs");
    assert.deepEqual(charge(job), [0, false]);
  });

  test("takes only an error that proves nothing left as unsent", () => {
    const connect = { code: "ECONNREFUSED", syscall: "connect" };
    const lookup = { code: "ENOTFOUND", syscall: "getaddrinfo" };
    const cert = { code: "DEPTH_ZERO_SELF_SIGNED_CERT" };
    // Bun puts these on the error; Node on its cause, or on each cause of several addresses.
    for (const proof of [connect, lookup, cert]) {
      assert.equal(neverSent(proof), true);
      assert.equal(neverSent({ cause: proof }), true);
    }
    assert.equal(neverSent({ cause: { errors: [connect, connect] } }), true);
    for (const unsure of [
      { code: "ECONNRESET", syscall: "read" },
      { code: "UND_ERR_SOCKET" },
      { code: "EPROTO" },
      { cause: { errors: [connect, { code: "ETIMEDOUT" }] } },
      { cause: { errors: [] } },
      new Error("aborted"),
      undefined,
    ]) {
      assert.equal(neverSent(unsure), false, JSON.stringify(unsure));
    }
  });

  const kills: [string, Speak, string, RegExp][] = [
    ["before any header", () => {}, "charged 25 true", /needs 25 .*, 19 of 44 left/],
    ["in the body", (_, res) => half(res), "charged 21 false", /needs 25 .*, 23 of 44 left/],
  ];
  for (const [when, speak, written, refusal] of kills) {
    const estimated = written.endsWith("true");
    test(`an engine killed ${when} keeps the count`, { timeout: 60_000 }, async (t) => {
      const asked = signal();
      const s = await setup(t, {
        speak: (text, res) => {
          speak(text, res);
          asked.fire();
        },
      });
      const file = tempJournal();
      const script = join(import.meta.dirname, "children", "voice-engine.ts");
      const engine = spawnEngine(process.execPath, [script, file.path, s.api, s.dir], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      t.after(() => {
        engine.kill("SIGKILL");
        file.cleanup();
      });
      const events = engine as unknown as { once(event: "exit", listener: () => void): void };
      const exited = new Promise<void>((done) => events.once("exit", done));
      for await (const line of createInterface({ input: engine.stdout })) {
        if (line === written) break;
      }
      await asked.fired;
      engine.kill("SIGKILL");
      await exited;

      const journal = openJournal(file.path);
      const scheduler = createScheduler({
        journal,
        runners: [
          elevenLabsRunner({
            api: s.api,
            env: { FRAMEVISE_HOME: s.home, ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: VOICE },
          }),
        ],
        machine: { memBudgetGb: 11 },
        headroom: IDLE,
        creditCaps: () => ({ elevenlabs: 44 }),
      });
      try {
        // Said as the engine starts, before anything is asked for again.
        const [old] = journal.jobs(FILM);
        assert.equal(old?.status, "failed");
        assert.match(old?.reason ?? "", /it will never run/);
        assert.match(
          old?.reason ?? "",
          estimated ? /may already be charged/ : /21 credits were charged/,
        );
        assert.doesNotMatch(old?.reason ?? "", /nothing was/);
        const next = scheduler.submit({
          film: FILM,
          kind: ELEVENLABS_KIND,
          input: { lines: LINES, model: "eleven_v4", film: s.dir, out: s.out },
        });
        assert.match((await next.done).job.reason ?? "", refusal);
      } finally {
        await scheduler.close();
        journal.close();
      }
    });
  }
});

/** A journal that refuses each job record `bad` picks, as a full disk would. */
const refusing =
  (bad: (job: Job) => boolean) =>
  (journal: Journal): Journal => ({
    ...journal,
    appendJob: (film, job) => {
      if (bad(job)) throw new Error("database or disk is full");
      return journal.appendJob(film, job);
    },
  });

/** Waits until `ok()` holds; resolves whether it ever did. */
async function until(ok: () => boolean): Promise<boolean> {
  const end = performance.now() + waitMs();
  while (!ok()) {
    if (performance.now() > end) return false;
    await new Promise((done) => setTimeout(done, 10));
  }
  return true;
}

const posts = (seen: Seen[]) => seen.filter((r) => r.method === "POST");

describe("voice-elevenlabs when the journal refuses", () => {
  test("counts nothing for an estimate the journal refused, with nothing sent", async (t) => {
    let refusals = 0;
    const s = await setup(t, {
      cap: 25,
      wrap: refusing((job) => job.credits !== undefined && refusals++ === 0),
    });
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.equal(job.reason, "database or disk is full");
    assert.equal(job.credits, undefined);
    assert.equal(posts(s.seen).length, 0);
    const next = (await s.speak().done).job;
    assert.equal(next.status, "done", next.reason);
  });

  /** A voice job charged 40 whose record the journal refuses from the figure on. */
  const charged = async (t: TestContext, recheckMs?: number) => {
    const disk = { full: false, id: "" };
    const s = await setup(t, {
      cap: 60,
      ...(recheckMs ? { recheckMs } : {}),
      wrap: refusing((job) => disk.full && job.id === disk.id),
      speak: (text, res) => {
        disk.full = true;
        send(
          res,
          200,
          { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) },
          { "character-cost": "40" },
        );
      },
    });
    const handle = s.speak();
    disk.id = handle.id;
    const { job } = await handle.done;
    const written = () => s.journal.jobs(FILM).find((j) => j.id === handle.id);
    return { s, disk, job, written };
  };
  const another = (s: Awaited<ReturnType<typeof setup>>) =>
    s.speak({ out: join(s.dir, "film", "take-2") }).done;

  test("keeps counting the higher figure, and writes it once it can", async (t) => {
    const { s, disk, job, written } = await charged(t);
    assert.deepEqual([job.status, ...charge(job)], ["done", 40, false]);
    assert.deepEqual(charge(written() ?? {}), [25, true]);
    assert.match(s.logs.join("\n"), /journal refused .*40 elevenlabs credits/);
    assert.match((await another(s)).job.reason ?? "", /needs 25 elevenlabs credits, 20 of 60 left/);
    disk.full = false;
    await another(s);
    assert.deepEqual([written()?.status, ...charge(written() ?? {})], ["done", 40, false]);
  });

  test("writes the figure on its own once the journal takes it", async (t) => {
    const { disk, written } = await charged(t, 20);
    disk.full = false;
    assert.ok(await until(() => written()?.credits === 40));
  });

  test("writes the figure at close, and says so when it cannot", async (t) => {
    const healed = await charged(t);
    healed.disk.full = false;
    await healed.s.scheduler.close();
    assert.equal(healed.written()?.credits, 40);

    const lost = await charged(t);
    await lost.s.scheduler.close();
    assert.match(lost.s.logs.at(-1) ?? "", /not in the journal.*40 elevenlabs credits/);
  });
});

describe("voice-elevenlabs a figure far above its estimate", () => {
  test("is kept, and said on the job and at the cap", async (t) => {
    const s = await setup(t, { cap: 1000, speak: costing("1e300") });
    const first = s.speak();
    const { job } = await first.done;
    assert.equal(job.status, "done", job.reason);
    assert.equal(job.credits, 1e300);
    assert.match(job.reason ?? "", /reported 1e\+300 credits, more than 20 times the 25/);
    assert.match(job.reason ?? "", /usage page.*budget\.credits\.elevenlabs/);
    assert.deepEqual(s.journal.jobs(FILM), [job]);
    const next = (await s.speak({ out: join(s.dir, "film", "take-2") }).done).job;
    assert.equal(next.status, "refused");
    assert.match(next.reason ?? "", /^budget: needs 25 elevenlabs credits, 0 of 1000 left; /);
    assert.ok(next.reason?.includes(`job ${first.id}`), next.reason);
    assert.match(next.reason ?? "", /more than 20 times.*usage page.*budget\.credits\.elevenlabs/);
  });

  test("is not said of 20 times the estimate", async (t) => {
    const s = await setup(t, { speak: costing("500") });
    const { job } = await s.speak().done;
    assert.deepEqual([job.status, job.credits, job.reason], ["done", 500, undefined]);
  });

  test("is said once on a job that fails", async (t) => {
    const s = await setup(t, {
      speak: (_, res) => send(res, 422, {}, { "character-cost": "501" }),
    });
    const { job } = await s.speak().done;
    assert.match(
      job.reason ?? "",
      /^ElevenLabs answered HTTP 422; ElevenLabs charged 501 credits; elevenlabs reported 501 /,
    );
    assert.equal(job.reason?.split("more than 20 times").length, 2);
  });
});

describe("voice-elevenlabs requests at once", () => {
  /** A server that holds each speech request until the test answers it. */
  const holding = async (t: TestContext) => {
    const held: { text: string; answer: () => void }[] = [];
    const s = await setup(t, {
      speak: (text, res) => {
        held.push({ text, answer: () => spoken(text, res) });
      },
    });
    const take = (n: number) =>
      s.speak({ lines: [`take ${n}`], out: join(s.dir, "film", `take-${n}`) });
    const record = (id: string) => s.journal.jobs(FILM).find((j) => j.id === id);
    return { s, held, take, record };
  };

  test("holds no more than the limit open, in submit order, and a waiting one cancels", async (t) => {
    const { s, held, take, record } = await holding(t);
    const [first, second, third, fourth, fifth] = [1, 2, 3, 4, 5].map(take) as [
      ReturnType<typeof take>,
      ReturnType<typeof take>,
      ReturnType<typeof take>,
      ReturnType<typeof take>,
      ReturnType<typeof take>,
    ];
    // Two requests under way may reach the server in either order; a later turn may not.
    const answer = (text: string) => held.find((h) => h.text === text)?.answer();
    assert.equal(REQUESTS_AT_ONCE, 2);
    assert.ok(await until(() => held.length === 2));
    assert.ok(await until(() => record(third.id)?.reason !== undefined));
    assert.equal(s.seen.length, 4, "two model lists and two speech requests, no more");
    assert.deepEqual(
      [record(third.id)?.status, record(third.id)?.reason],
      ["queued", "waiting for a voice request slot: 2 are open at once at most"],
    );
    third.cancel();
    assert.equal((await third.done).job.status, "cancelled");
    answer("take 1");
    assert.equal((await first.done).job.status, "done");
    assert.ok(await until(() => held.length === 3));
    assert.equal(held[2]?.text, "take 4");
    assert.equal(record(fourth.id)?.reason, undefined);
    answer("take 2");
    assert.ok(await until(() => held.length === 4));
    assert.equal(held[3]?.text, "take 5");
    answer("take 4");
    answer("take 5");
    for (const job of [second, fourth, fifth]) assert.equal((await job.done).job.status, "done");
    assert.equal(posts(s.seen).length, 4, "the cancelled one was never sent");
  });

  test("sends the same take asked twice at once only once", async (t) => {
    const { s, held, take } = await holding(t);
    const first = take(1);
    for (const out of ["take-1", "Take-1"]) {
      const { job } = await s.speak({ out: join(s.dir, "film", out) }).done;
      assert.equal(job.status, "failed");
      assert.ok(job.reason?.includes(`already being asked for by job ${first.id}`), job.reason);
      assert.match(job.reason ?? "", /nothing was sent; wait for that job/);
      assert.equal(job.credits, undefined);
    }
    assert.ok(await until(() => held.length === 1));
    held[0]?.answer();
    assert.equal((await first.done).job.status, "done");
    assert.equal(posts(s.seen).length, 1);
  });

  test("lets a take be asked again once its job is over", async (t) => {
    const s = await setup(t, { speak: (_, res) => send(res, 401, {}) });
    for (const _ of [1, 2]) assert.match((await s.speak().done).job.reason ?? "", /HTTP 401/);
    assert.equal(posts(s.seen).length, 2);
  });
});

describe("voice-elevenlabs one folder by two spellings", () => {
  const slow: Speak = (text, res) => void setTimeout(() => spoken(text, res), 100);
  /** Two jobs at once, each a film folder and an out folder under the test's own folder. */
  const spellings: [string, [string, string], [string, string]][] = [
    ["a link to the film", ["film", "film/a"], ["link", "link/a"]],
    ["a link to the film, for the out folder only", ["film", "film/a"], ["link", "film/a"]],
    ["a link inside the film", ["film", "film/sub/a"], ["film", "film/alias/a"]],
    ["composed and decomposed letters", ["film", "film/caf\u00e9"], ["film", "film/cafe\u0301"]],
    ["a sharp s and two", ["film", "film/stra\u00dfe"], ["film", "film/STRASSE"]],
    ["a capital sharp s", ["film", "film/stra\u1e9ee"], ["film", "film/strasse"]],
    [
      "capital and small sigmas",
      ["film", "film/\u039f\u0394\u039f\u03a3"],
      ["film", "film/\u03bf\u03b4\u03bf\u03c3"],
    ],
    [
      "the two small sigmas",
      ["film", "film/\u03bf\u03b4\u03bf\u03c2"],
      ["film", "film/\u03bf\u03b4\u03bf\u03c3"],
    ],
  ];
  for (const [name, one, two] of spellings) {
    test(`sends one take once through ${name}`, async (t) => {
      const s = await setup(t, { speak: slow });
      mkdirSync(join(s.dir, "film", "sub"), { recursive: true });
      symlinkSync(join(s.dir, "film"), join(s.dir, "link"));
      symlinkSync(join(s.dir, "film", "sub"), join(s.dir, "film", "alias"));
      const jobs = [one, two].map(([film, out]) =>
        s.speak({ film: join(s.dir, film), out: join(s.dir, out) }),
      );
      const [first, second] = await Promise.all(jobs.map((j) => j.done));
      assert.equal(first?.job.status, "done", first?.job.reason);
      assert.equal(second?.job.status, "failed");
      assert.equal(second?.job.credits, undefined);
      assert.equal(posts(s.seen).length, 1);
    });
  }

  test("sends two honest takes in a row, both", async (t) => {
    const s = await setup(t);
    for (const name of ["caf\u00e9", "cafe"]) {
      const { job } = await s.speak({ out: join(s.dir, "film", name) }).done;
      assert.equal(job.status, "done", job.reason);
    }
    assert.equal(posts(s.seen).length, 2);
  });
});

describe("voice-elevenlabs a journal that stays full", () => {
  test("ends no job and no engine over the reasons of a queue, and says it once", async (t) => {
    const disk = { full: false };
    const s = await setup(t, {
      runners: [FAKES.big],
      recheckMs: 20,
      wrap: refusing(() => disk.full),
      speak: (text, res) => {
        disk.full = true;
        send(
          res,
          200,
          { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) },
          { "character-cost": "40" },
        );
      },
    });
    const big = (label: string) =>
      s.scheduler.submit({ film: FILM, kind: "fake.big", input: { label, ms: 100 } });
    const running = big("a");
    const waiting = [big("b"), big("c")];
    const voice = s.speak();
    assert.equal((await voice.done).job.credits, 40);
    // Each ends, the engine with them: a job whose start the journal refuses fails.
    for (const job of [running, ...waiting]) await job.done;
    assert.equal(s.logs.filter((m) => /journal refused to show/.test(m)).length, 1);
    disk.full = false;
    const written = () => s.journal.jobs(FILM).find((j) => j.id === voice.id)?.credits;
    assert.ok(await until(() => written() === 40), "the figure memory held is written");
  });
});

describe("voice-elevenlabs what a refused figure leaves", () => {
  const answering = (status: number, cost: string, disk: { full: boolean }): Speak => {
    return (text, res) => {
      disk.full = true;
      const body = { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) };
      send(res, status, status === 200 ? body : {}, { "character-cost": cost });
    };
  };

  test("keeps a failed job's real charge", async (t) => {
    const disk = { full: false };
    const s = await setup(t, {
      wrap: refusing(() => disk.full),
      speak: answering(422, "40", disk),
    });
    const { job } = await s.speak().done;
    assert.deepEqual([job.status, ...charge(job)], ["failed", 40, false]);
    disk.full = false;
    await s.scheduler.close();
    assert.equal(s.journal.jobs(FILM)[0]?.credits, 40);
  });

  test("counts the journal's estimate over a lower figure still owed", async (t) => {
    const disk = { full: false, id: "" };
    const s = await setup(t, {
      cap: 40,
      wrap: refusing((job) => disk.full && job.id === disk.id),
      speak: answering(200, "2", disk),
    });
    const handle = s.speak();
    disk.id = handle.id;
    assert.equal((await handle.done).job.credits, 2);
    const next = (await s.speak({ out: join(s.dir, "film", "take-2") }).done).job;
    assert.match(next.reason ?? "", /needs 25 elevenlabs credits, 15 of 40 left/);
  });

  test("leaves every waiting take when one that had waited is cancelled", async (t) => {
    // One that had waited has no answer, so its cancel finds it under way.
    const held = signal();
    const s = await setup(t, {
      speak: (text, res) => (text === "take 2" ? held.fire() : spoken(text, res)),
    });
    const jobs = [0, 1, 2, 3, 4, 5].map((n) =>
      s.speak({ lines: [`take ${n}`], out: join(s.dir, "film", `take-${n}`) }),
    );
    await held.fired;
    jobs[2]?.cancel();
    const ended: string[] = [];
    for (const job of jobs) void job.done.then((r) => ended.push(r.job.status));
    assert.ok(await until(() => ended.length === 6), `only ${ended.join()} ended`);
    assert.equal(ended.filter((status) => status === "done").length, 5);
  });
});

describe("voice-elevenlabs the cap when a take's turn comes", () => {
  test("sends no waiting take once the charges have passed the cap", async (t) => {
    const s = await setup(t, {
      cap: 300,
      speak: costing("500", 2),
    });
    const jobs = [0, 1, 2, 3, 4].map((n) => s.speak({ out: join(s.dir, "film", `take-${n}`) }));
    const results = (await Promise.all(jobs.map((j) => j.done))).map((r) => r.job);
    assert.equal(posts(s.seen).length, 2, "the two already sent are not cancelled");
    assert.deepEqual(
      results.map((j) => [j.status, j.credits]),
      [
        ["done", 500],
        ["done", 500],
        ["refused", undefined],
        ["refused", undefined],
        ["refused", undefined],
      ],
    );
    assert.match(
      results[4]?.reason ?? "",
      /^budget: 1000 elevenlabs credits are charged or under way, and the film's cap is 300: this job needs 25, was not sent and nothing was taken for it/,
    );
    for (const refused of results.slice(2)) {
      assert.match(
        refused.reason ?? "",
        /usage page; to go on, raise budget\.credits\.elevenlabs in film\.json to 1025 or more$/,
      );
    }
    assert.deepEqual(s.journal.jobs(FILM), results);
  });

  test("sends every waiting take that still fits", async (t) => {
    const s = await setup(t, {
      cap: 125,
      speak: (_, res) => send(res, 500, {}),
    });
    const jobs = [0, 1, 2, 3, 4].map((n) => s.speak({ out: join(s.dir, "film", `take-${n}`) }));
    await Promise.all(jobs.map((j) => j.done));
    assert.equal(posts(s.seen).length, 5);
  });
});

describe("voice-elevenlabs what a cap's words say", () => {
  test("tells what to do about a late refusal with no figure far above", async (t) => {
    const s = await setup(t, { cap: 75, speak: costing("60", 2) });
    const jobs = [0, 1, 2].map((n) => s.speak({ out: join(s.dir, "film", `take-${n}`) }));
    const last = (await Promise.all(jobs.map((j) => j.done)))[2]?.job;
    assert.equal(last?.status, "refused");
    assert.doesNotMatch(last?.reason ?? "", /times|this take/);
    assert.match(
      last?.reason ?? "",
      /nothing was taken for it; 60 of the count is what job \S+ reported, most of the film's cap of 75; check your elevenlabs usage page; to go on, raise budget\.credits\.elevenlabs in film\.json to 145 or more$/,
    );
  });

  test("gives no advice to raise a cap that is still above the count", async (t) => {
    const s = await setup(t, { speak: costing("501") });
    const { job } = await s.speak().done;
    assert.match(
      job.reason ?? "",
      /more than 20 times.*: all of it counts against the film's cap; check your elevenlabs usage page$/,
    );
    assert.doesNotMatch(job.reason ?? "", /raise/);
  });
});

describe("voice-elevenlabs a folder filled while its take waits", () => {
  for (const file of ["take.mp3", "words.json"]) {
    test(`is not sent once ${file} is there, and says so`, async (t) => {
      const held: (() => void)[] = [];
      const s = await setup(t, {
        speak: (text, res) => {
          if (held.length < 2) held.push(() => spoken(text, res));
          else spoken(text, res);
        },
      });
      const take = (n: number) => s.speak({ out: join(s.dir, "film", `take-${n}`) });
      const jobs = [1, 2, 3].map(take);
      assert.ok(await until(() => held.length === 2));
      mkdirSync(join(s.dir, "film", "take-3"), { recursive: true });
      writeFileSync(join(s.dir, "film", "take-3", file), "someone else's");
      for (const answer of held) answer();
      const results = (await Promise.all(jobs.map((j) => j.done))).map((r) => r.job);
      assert.equal(results[2]?.status, "failed");
      assert.match(results[2]?.reason ?? "", /already holds a take.*nothing was sent/);
      assert.equal(results[2]?.credits, undefined);
      assert.equal(posts(s.seen).length, 2);
      assert.equal(readFileSync(join(s.dir, "film", "take-3", file), "utf8"), "someone else's");
    });
  }
});

describe("voice-elevenlabs a folder named like a far charge", () => {
  test("still has its absurd charge said", async (t) => {
    const s = await setup(t, {
      speak: (_, res) => send(res, 200, {}, { "character-cost": "9999" }),
    });
    const out = join(s.dir, "film", "more than 20 times");
    const { job } = await s.speak({ out }).done;
    assert.equal(job.farAbove, true);
    assert.match(job.reason ?? "", /reported 9999 credits, more than 20 times the 25/);
  });
});

describe("voice-elevenlabs a place taken while its take waits", () => {
  const cases: [string, (dir: string) => void, RegExp][] = [
    [
      "a link out of the film at the folder",
      (dir) => {
        mkdirSync(join(dir, "away"));
        symlinkSync(join(dir, "away"), join(dir, "film", "take-3"));
      },
      /is a link/,
    ],
    [
      "a link to nothing at take.mp3",
      (dir) => {
        mkdirSync(join(dir, "film", "take-3"));
        symlinkSync(join(dir, "nowhere"), join(dir, "film", "take-3", "take.mp3"));
      },
      /is a link/,
    ],
    [
      "a plain file with the folder's name",
      (dir) => writeFileSync(join(dir, "film", "take-3"), "x"),
      /is not a folder/,
    ],
  ];
  for (const [name, take, why] of cases) {
    test(`is not sent over ${name}, and says why`, async (t) => {
      const held: (() => void)[] = [];
      const s = await setup(t, {
        speak: (text, res) => {
          if (held.length < 2) held.push(() => spoken(text, res));
          else spoken(text, res);
        },
      });
      const speak = (n: number) => s.speak({ out: join(s.dir, "film", `take-${n}`) });
      const jobs = [1, 2, 3].map(speak);
      assert.ok(await until(() => held.length === 2));
      mkdirSync(join(s.dir, "film"), { recursive: true });
      take(s.dir);
      for (const answer of held) answer();
      const results = (await Promise.all(jobs.map((j) => j.done))).map((r) => r.job);
      assert.equal(results[2]?.status, "failed");
      assert.match(results[2]?.reason ?? "", why);
      assert.match(results[2]?.reason ?? "", /nothing was sent$/);
      assert.equal(results[2]?.credits, undefined);
      assert.equal(posts(s.seen).length, 2);
    });
  }
});

/** Takes submitted against a server that holds each speech request until the test answers it. */
async function held(t: TestContext, options: Parameters<typeof setup>[1] = {}) {
  const answers: ((cost?: string) => void)[] = [];
  const s = await setup(t, {
    ...options,
    speak: (text, res) => {
      answers.push((cost = "21") =>
        send(
          res,
          200,
          { audio_base64: AUDIO.toString("base64"), alignment: alignment(text) },
          { "character-cost": cost },
        ),
      );
    },
  });
  const take = (n: number) => s.speak({ out: join(s.dir, "film", `take-${n}`) });
  return { s, answers, take };
}

/** Moves the film folder away, as a person who renames it does. */
const move = (dir: string) => renameSync(join(dir, "film"), join(dir, "moved"));

describe("voice-elevenlabs a film folder that is gone or moved", () => {
  test("sends nothing for a film folder that is not there", async (t) => {
    const s = await setup(t);
    move(s.dir);
    const { job } = await s.speak().done;
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /no film folder at .*film: nothing was sent$/);
    assert.equal(s.seen.length, 0);
    assert.equal(existsSync(join(s.dir, "film")), false);
  });

  const befores: [string, (dir: string) => void][] = [
    ["moved", move],
    [
      "moved, with another folder at its path",
      (dir) => {
        move(dir);
        mkdirSync(join(dir, "film"));
      },
    ],
    ["deleted", (dir) => rmSync(join(dir, "film"), { recursive: true })],
  ];
  for (const [name, gone] of befores) {
    test(`sends no waiting take once the film is ${name}`, { timeout: 60_000 }, async (t) => {
      const { s, answers, take } = await held(t);
      const jobs = [1, 2, 3].map(take);
      assert.ok(await until(() => answers.length === 2));
      gone(s.dir);
      for (const answer of answers) answer();
      const third = (await jobs[2]?.done)?.job;
      await Promise.all(jobs.map((j) => j.done));
      assert.equal(third?.status, "failed");
      assert.match(third?.reason ?? "", /film folder .* moved or deleted.*nothing was sent$/);
      assert.equal(third?.credits, undefined);
      assert.equal(posts(s.seen).length, 2);
    });

    test(`sends nothing when the film is ${name} while the models are listed`, async (t) => {
      const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
        models: (res) => {
          gone(s.dir);
          send(res, 200, [{ model_id: "eleven_v4" }]);
        },
      });
      const { job } = await s.speak().done;
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /moved or deleted; nothing was sent$/);
      assert.equal(posts(s.seen).length, 0);
    });
  }

  /** The audio is in the engine home, its owner's only, and nothing is made at the old path. */
  const inHome = (s: { dir: string; home: string }, id: string, reason: string) => {
    const kept = join(s.home, "failed-voice", id);
    assert.ok(reason.includes(`what arrived is kept in ${kept};`), reason);
    assert.deepEqual(readFileSync(join(kept, "audio.mp3")), AUDIO);
    assert.equal(statSync(kept).mode & 0o777, 0o700);
    assert.equal(statSync(join(s.home, "failed-voice")).mode & 0o777, 0o700);
    assert.equal(statSync(join(kept, "audio.mp3")).mode & 0o777, 0o600);
    assert.equal(existsSync(join(s.dir, "film")), false);
  };

  for (const [name, gone] of [
    ["moved", move],
    ["deleted", (dir: string) => rmSync(join(dir, "film"), { recursive: true })],
  ] as const) {
    test(`keeps the take at home when the film is ${name} before the answer`, async (t) => {
      const { s, answers, take } = await held(t);
      const handle = take(1);
      assert.ok(await until(() => answers.length === 1));
      gone(s.dir);
      answers[0]?.();
      const { job } = await handle.done;
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /moved or deleted.*ElevenLabs charged 21 credits$/);
      inHome(s, handle.id, job.reason ?? "");
    });
  }

  test("keeps the take at home when the film moves while the answer arrives", async (t) => {
    let end = () => {};
    const s = await setup(t, {
      speak: (text, res) => {
        half(res);
        end = () => void res.end(`"alignment":${JSON.stringify(alignment(text))}}`);
      },
    });
    const handle = s.speak();
    assert.ok(await until(() => s.journal.jobs(FILM)[0]?.credits === 21));
    move(s.dir);
    end();
    const { job } = await handle.done;
    assert.match(job.reason ?? "", /moved or deleted/);
    inHome(s, handle.id, job.reason ?? "");
  });

  for (const how of ["cancel", "close"] as const) {
    test(`still says where the take is after a ${how}`, async (t) => {
      const { part } = wire(t);
      const s = await setup(t, { speak: (_, res) => half(res) });
      const handle = s.speak();
      await part;
      move(s.dir);
      if (how === "cancel") handle.cancel();
      else await s.scheduler.close();
      const { job } = await handle.done;
      assert.equal(job.status, "cancelled");
      inHome(s, handle.id, job.reason ?? "");
    });
  }
});

describe("voice-elevenlabs an outcome that is not known", () => {
  const unknown: [string, Speak][] = [
    ["a 500 with no charge", (_, res) => void send(res, 500, {})],
    ["a redirect", (_, res) => void res.writeHead(307, { location: "/x" }).end()],
    ["a dropped connection", (_, res) => void res.destroy()],
    [
      "a 400 with a charge that cannot be read",
      (_, res) => {
        send(res, 400, {}, { "character-cost": "many" });
      },
    ],
    ["a 200 with no charge that breaks off", (_, res) => void res.end("{")],
  ];
  for (const [name, speak] of unknown) {
    test(`says it may already be charged after ${name}`, async (t) => {
      const s = await setup(t, { speak });
      const { job } = await s.speak().done;
      assert.match(job.reason ?? "", /may already be charged/);
      assert.doesNotMatch(job.reason ?? "", /ElevenLabs charged/);
    });
  }

  test("says so of a take cancelled with no answer yet", async (t) => {
    const { answers, take } = await held(t);
    const handle = take(1);
    assert.ok(await until(() => answers.length === 1));
    handle.cancel();
    const { job } = await handle.done;
    assert.equal(job.status, "cancelled");
    assert.match(job.reason ?? "", /may already be charged.*elevenlabs usage page/);
  });

  test("says nothing of a charge on a take cancelled before it was sent", async (t) => {
    const { s, answers, take } = await held(t);
    const jobs = [1, 2, 3].map(take);
    assert.ok(await until(() => answers.length === 2));
    jobs[2]?.cancel();
    assert.equal((await jobs[2]?.done)?.job.reason, undefined);
    for (const answer of answers) answer();
    await s.scheduler.close();
  });
});

describe("voice-elevenlabs what a refusal says is not spent yet", () => {
  const under = /(\d+) of the count is for jobs still waiting or under way/;
  const wait = /wait for them to end and ask again before you raise the cap: that may be enough/;

  test("says to wait for two takes that are waiting or under way", async (t) => {
    const { s, answers, take } = await held(t, { cap: 70 });
    const [first, second] = [1, 2].map(take);
    const { job } = await take(3).done;
    assert.equal(job.status, "refused");
    assert.match(job.reason ?? "", /needs 25 elevenlabs credits, 20 of 70 left/);
    assert.equal(under.exec(job.reason ?? "")?.[1], "50");
    assert.match(job.reason ?? "", wait);
    assert.doesNotMatch(job.reason ?? "", /raise budget/);
    assert.ok(await until(() => answers.length === 2));
    for (const answer of answers) answer();
    await first?.done;
    await second?.done;
    const again = take(3);
    assert.ok(await until(() => answers.length === 3));
    answers[2]?.();
    assert.equal((await again.done).job.status, "done");
    assert.equal(posts(s.seen).length, 3);
  });

  test("says to wait, not to raise the cap, beside a large charge", async (t) => {
    const { answers, take } = await held(t, { cap: 75 });
    const [first, second] = [1, 2].map(take);
    assert.ok(await until(() => answers.length === 2));
    answers[0]?.("40");
    await Promise.race([first?.done, second?.done]);
    const { job } = await take(3).done;
    assert.equal(under.exec(job.reason ?? "")?.[1], "25");
    assert.match(job.reason ?? "", wait);
    assert.doesNotMatch(job.reason ?? "", /raise budget/);
    answers[1]?.("10");
  });

  test("says waiting alone is not enough when it is not", async (t) => {
    const { answers, take } = await held(t, { cap: 30 });
    const first = take(1);
    assert.ok(await until(() => answers.length === 1));
    answers[0]?.("21");
    await first.done;
    const { job } = await take(2).done;
    assert.equal(job.status, "refused");
    assert.doesNotMatch(job.reason ?? "", /estimate|waiting|wait for/);
  });

  test("says which part is only an estimate of a take that ended", async (t) => {
    const s = await setup(t, { cap: 40, speak: (_, res) => void res.destroy() });
    await s.speak().done;
    const { job } = await s.speak().done;
    assert.match(
      job.reason ?? "",
      /25 of the count is only an estimate.*may already be charged.*waiting will not change that/,
    );
    assert.doesNotMatch(job.reason ?? "", wait);
  });

  test("says to wait when a take's turn comes and another is still out", async (t) => {
    const { answers, take } = await held(t, { cap: 75 });
    const jobs = [1, 2, 3].map(take);
    assert.ok(await until(() => answers.length === 2));
    answers[0]?.("40");
    const third = (await jobs[2]?.done)?.job;
    assert.equal(third?.status, "refused");
    assert.equal(under.exec(third?.reason ?? "")?.[1], "25");
    assert.match(third?.reason ?? "", /was not sent and nothing was taken for it/);
    assert.match(third?.reason ?? "", wait);
    assert.doesNotMatch(third?.reason ?? "", /raise budget/);
    answers[1]?.("10");
  });
});

describe("voice-elevenlabs rows an engine that died left", () => {
  /** A new engine on a journal that already holds `rows`. */
  const restart = async (t: TestContext, rows: Job[]) => {
    const file = tempJournal();
    const journal = openJournal(file.path);
    for (const row of rows) journal.appendJob(FILM, row);
    const s = await setup(t, { wrap: () => journal });
    t.after(() => {
      journal.close();
      file.cleanup();
    });
    return { s, journal };
  };
  const old = (row: Partial<Job>): Job => ({
    id: "old",
    kind: ELEVENLABS_KIND,
    status: "running",
    ...row,
  });

  const lookIn = /look in its folder, and in failed-voice in framevise's home,/;

  test("says where to look when the charge of a dead engine's row is known", async (t) => {
    const { s, journal } = await restart(t, [old({ id: "paid", credits: 21 })]);
    await s.speak().done;
    assert.match(journal.jobs(FILM)[0]?.reason ?? "", /21 credits were charged/);
    assert.match(journal.jobs(FILM)[0]?.reason ?? "", lookIn);
  });

  test("says of a journal from before, at the film's first job, what became of them", async (t) => {
    const { s, journal } = await restart(t, [
      old({ id: "sent", credits: 25, estimated: true }),
      old({ id: "waiting", status: "queued", reason: "waiting for a voice request slot" }),
      old({ id: "free", credits: 0 }),
      old({ id: "local", kind: "hyperframes", progress: 0.5 }),
    ]);
    await s.speak().done;
    const [sent, waiting, free, local] = journal.jobs(FILM);
    for (const row of [sent, waiting, free, local]) {
      assert.equal(row?.status, "failed");
      assert.match(row?.reason ?? "", /it will never run/);
    }
    assert.match(sent?.reason ?? "", /may already be charged .*25 credits/);
    assert.match(sent?.reason ?? "", lookIn);
    assert.deepEqual(charge(sent ?? {}), [25, true]);
    assert.match(waiting?.reason ?? "", /no paid request was recorded for it/);
    assert.match(free?.reason ?? "", /nothing was charged for it/);
    assert.equal(local?.progress, undefined);
    assert.doesNotMatch(local?.reason ?? "", /charged|paid/);
  });

  /** A child engine on a journal of its own, killed once `ready` holds; then the journal reopened. */
  const killed = async (
    t: TestContext,
    s: Awaited<ReturnType<typeof setup>>,
    takes: number,
    ready: () => boolean,
  ) => {
    const file = tempJournal();
    const script = join(import.meta.dirname, "children", "voice-engine.ts");
    const argv = [script, file.path, s.api, s.dir, String(takes)];
    const engine = spawnEngine(process.execPath, argv, { stdio: "ignore" });
    t.after(() => {
      engine.kill("SIGKILL");
      file.cleanup();
    });
    const events = engine as unknown as { once(event: "exit", listener: () => void): void };
    const exited = new Promise<void>((done) => events.once("exit", done));
    assert.ok(await until(ready));
    engine.kill("SIGKILL");
    await exited;
    const journal = openJournal(file.path);
    const scheduler = createScheduler({
      journal,
      runners: [elevenLabsRunner({ api: s.api, env: { FRAMEVISE_HOME: s.home } })],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
      creditCaps: () => ({ elevenlabs: ROOMY }),
    });
    await scheduler.close();
    const rows = journal.jobs(FILM);
    journal.close();
    return rows;
  };

  test("says of sent and waiting takes what each may have cost", { timeout: 60_000 }, async (t) => {
    const { s, answers } = await held(t);
    const rows = await killed(t, s, 3, () => answers.length === 2);
    assert.deepEqual(
      rows.map((r) => r.status),
      ["failed", "failed", "failed"],
    );
    for (const sent of rows.slice(0, 2)) assert.match(sent.reason ?? "", /may already be charged/);
    assert.match(rows[2]?.reason ?? "", /it will never run, and no paid request was recorded/);
    assert.doesNotMatch(rows[2]?.reason ?? "", /may already be charged/);
  });

  test("says of a take killed before it was sent", { timeout: 60_000 }, async (t) => {
    let listing = false;
    const s = await setup(t, {
      models: () => {
        listing = true;
      },
    });
    const [row] = await killed(t, s, 1, () => listing);
    assert.match(row?.reason ?? "", /it will never run, and no paid request was recorded/);
    assert.equal(posts(s.seen).length, 0);
  });

  test("leaves a job under way in this engine as it is", async (t) => {
    const { s, answers, take } = await held(t);
    const first = take(1);
    assert.ok(await until(() => answers.length === 1));
    const second = take(2);
    assert.equal(s.journal.jobs(FILM)[0]?.status, "running");
    assert.ok(await until(() => answers.length === 2));
    for (const answer of answers) answer();
    assert.equal((await first.done).job.status, "done");
    assert.equal((await second.done).job.status, "done");
  });
});

describe("voice-elevenlabs an error answer with a charge", () => {
  for (const status of [422, 500]) {
    test(`says what an HTTP ${status} charged`, async (t) => {
      const s = await setup(t, {
        speak: (_, res) => send(res, status, {}, { "character-cost": "12" }),
      });
      const { job } = await s.speak().done;
      assert.match(job.reason ?? "", new RegExp(`HTTP ${status}; ElevenLabs charged 12 credits$`));
    });
  }
});

/** Fails the writes `bad` picks, each after half of its bytes, as a disk that fills up does. */
const filling =
  (bad: (path: string) => boolean) =>
  (path: string, fd: number, data: string | Uint8Array): void => {
    if (!bad(path)) {
      writeFileSync(fd, data);
      return;
    }
    const bytes = Buffer.from(data);
    writeSync(fd, bytes.subarray(0, bytes.length >> 1));
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  };

/** The names of every file under `dir`. */
const filesUnder = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) =>
    statSync(join(dir, f)).isFile(),
  );

const elsewhere = (path: string) => /\.failed-|failed-voice/.test(path);

describe("voice-elevenlabs a take that cannot be written whole", () => {
  test("names the take that is there when only its words could not be written", async (t) => {
    const s = await setup(t, {
      write: filling((path) => path.endsWith("words.json") || elsewhere(path)),
    });
    const { job } = await s.speak().done;
    const take = join(s.out, "take.mp3");
    assert.equal(job.status, "failed");
    assert.ok(job.reason?.includes(`the whole take is at ${take}, without its words`), job.reason);
    assert.doesNotMatch(job.reason ?? "", /could not be kept/);
    assert.deepEqual(readFileSync(take), AUDIO);
    assert.deepEqual(filesUnder(s.dir), [join("film", "take-1", "take.mp3")]);
  });

  test("never removes or names over a words file that arrived", async (t) => {
    const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
      speak: (text, res) => {
        mkdirSync(s.out, { recursive: true });
        writeFileSync(join(s.out, "words.json"), "someone else's");
        spoken(text, res);
      },
    });
    const { job } = await s.speak().done;
    assert.ok(job.reason?.includes(`the whole take is at ${join(s.out, "take.mp3")}`), job.reason);
    assert.equal(readFileSync(join(s.out, "words.json"), "utf8"), "someone else's");
  });

  test("leaves no half take to block the next try", async (t) => {
    let full = true;
    const s = await setup(t, {
      write: filling((path) => full && path.endsWith("take.mp3")),
    });
    const { job } = await s.speak().done;
    assert.match(job.reason ?? "", /ENOSPC.*what arrived is kept in/);
    assert.equal(existsSync(join(s.out, "take.mp3")), false);
    full = false;
    const next = (await s.speak().done).job;
    assert.equal(next.status, "done", next.reason);
  });

  test("leaves no empty file where the audio could not be kept", async (t) => {
    const s = await setup(t, {
      write: filling((path) => path.endsWith("take.mp3") || elsewhere(path)),
    });
    const { job } = await s.speak().done;
    assert.match(job.reason ?? "", /what arrived could not be kept \(ENOSPC\)/);
    assert.deepEqual(filesUnder(s.dir), []);
  });

  test("says the audio is kept when only its alignment could not be", async (t) => {
    const s = await setup(t, {
      write: filling((path) => path.endsWith("take.mp3") || path.endsWith("alignment.json")),
    });
    const handle = s.speak();
    const { job } = await handle.done;
    const kept = `${s.out}.failed-${handle.id}`;
    assert.ok(
      job.reason?.includes(`the audio is kept in ${kept}, without its alignment`),
      job.reason,
    );
    assert.deepEqual(readFileSync(join(kept, "audio.mp3")), AUDIO);
    assert.equal(existsSync(join(kept, "alignment.json")), false);
  });
});

describe("voice-elevenlabs a place that cannot be written", () => {
  /** Makes `dir` read-only until the test ends. */
  const readOnly = (t: TestContext, dir: string) => {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    t.after(() => {
      if (existsSync(dir)) chmodSync(dir, 0o755);
    });
  };
  const cases: [string, string][] = [
    ["the film folder", "film"],
    ["the take's folder", join("film", "take-1")],
  ];
  for (const [name, dir] of cases) {
    test(`sends nothing when ${name} is read-only`, async (t) => {
      const s = await setup(t);
      readOnly(t, join(s.dir, dir));
      const { job } = await s.speak().done;
      chmodSync(join(s.dir, dir), 0o755);
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /cannot be written \(EACCES\).*; nothing was sent$/);
      assert.equal(job.credits, undefined);
      assert.equal(s.seen.length, 0);
    });
  }

  test("sends nothing when the folder turns read-only while the models are listed", async (t) => {
    const s: Awaited<ReturnType<typeof setup>> = await setup(t, {
      models: (res) => {
        readOnly(t, join(s.dir, "film"));
        send(res, 200, [{ model_id: "eleven_v4" }]);
      },
    });
    const { job } = await s.speak().done;
    chmodSync(join(s.dir, "film"), 0o755);
    assert.match(job.reason ?? "", /cannot be written.*; nothing was sent$/);
    assert.equal(posts(s.seen).length, 0);
  });

  test("sends nothing to a full disk, and leaves nothing of the trial", async (t) => {
    const s = await setup(t, { write: filling(() => true) });
    const { job } = await s.speak().done;
    assert.match(job.reason ?? "", /cannot be written \(ENOSPC\).*; nothing was sent$/);
    assert.equal(s.seen.length, 0);
    assert.deepEqual(filesUnder(s.dir), []);
  });

  test("leaves only the take and its words after a trial write", async (t) => {
    const s = await setup(t);
    assert.equal((await s.speak().done).job.status, "done");
    assert.deepEqual(readdirSync(s.out).sort(), ["take.mp3", "words.json"]);
    assert.deepEqual(readdirSync(join(s.dir, "film")), ["take-1"]);
  });
});

describe("voice-elevenlabs the order of a refusal", () => {
  test("advises waiting right after the takes that can be waited for", async (t) => {
    let calls = 0;
    const s = await setup(t, {
      cap: 70,
      speak: (_, res) => {
        if (calls++ === 0) res.destroy();
      },
    });
    const take = (n: number) => s.speak({ out: join(s.dir, "film", `take-${n}`) });
    await take(1).done;
    take(2);
    const { job } = await take(3).done;
    assert.match(
      job.reason ?? "",
      /may end up costing less; wait for them to end and ask again before you raise the cap: that may be enough; 25 of the count is only an estimate/,
    );
  });
});
