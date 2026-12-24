/**
 * The money rules of a paid job, through the scheduler and the voice runner against a fake local
 * server that counts what it is sent: no test reaches ElevenLabs or reads a real key.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { capsOf } from "../../src/film/caps.ts";
import {
  createScheduler,
  ELEVENLABS_KIND,
  elevenLabsRunner,
  type Runner,
  type SchedulerOptions,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { IDLE } from "./helpers.ts";

const KEY = "sk_FAKEKEY0123456789abcdef";
const VOICE = "Vq7FakeVoiceId99XyZ";
const FILM = "screencast";
/** 51 characters: 25 credits at the estimate. */
const LINES = ["Debounce your search box.", "It waits, then asks once."];

const signal = () => {
  let fire = () => {};
  const fired = new Promise<void>((done) => {
    fire = done;
  });
  return { fire, fired };
};

function speak(text: string, res: ServerResponse): void {
  const characters = [...text];
  res.writeHead(200, { "content-type": "application/json", "character-cost": "21" });
  res.end(
    JSON.stringify({
      audio_base64: Buffer.from("ID3 fake take").toString("base64"),
      alignment: {
        characters,
        character_start_times_seconds: characters.map((_, i) => i / 10),
        character_end_times_seconds: characters.map((_, i) => (i + 1) / 10),
      },
    }),
  );
}

interface Options {
  /** `budget.credits` of the film's `film.json`; none leaves the file with no budget. */
  credits?: Record<string, unknown>;
  /** In place of the real reader, to answer what it never would. */
  creditCaps?: SchedulerOptions["creditCaps"];
  env?: NodeJS.ProcessEnv;
  speak?: typeof speak;
  runners?: Runner[];
}

async function setup(t: TestContext, options: Options = {}) {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(`${req.method} ${req.url?.split("?")[0]}`);
    if (req.method === "GET") {
      res.end(JSON.stringify([{ model_id: "eleven_v4", can_do_text_to_speech: true }]));
    } else (options.speak ?? speak)(JSON.parse(body).text, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const api = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const dir = mkdtempSync(join(tmpdir(), "fv-money-"));
  const home = join(dir, "home");
  const film = join(dir, "film");
  mkdirSync(home);
  mkdirSync(film);
  const filmJson = join(film, "film.json");
  const setCaps = (credits?: Record<string, unknown>) =>
    writeFileSync(
      filmJson,
      JSON.stringify({ id: FILM, ...(credits ? { budget: { credits } } : {}) }),
    );
  setCaps(options.credits);
  const file = tempJournal();
  const journal = openJournal(file.path);
  const logs: string[] = [];
  const env = options.env ?? {
    FRAMEVISE_HOME: home,
    ELEVENLABS_API_KEY: KEY,
    ELEVENLABS_VOICE_ID: VOICE,
  };
  const scheduler = createScheduler({
    journal,
    runners: [elevenLabsRunner({ api, env }), ...(options.runners ?? [])],
    machine: { memBudgetGb: 11 },
    headroom: IDLE,
    log: (m) => logs.push(m),
    creditCaps: options.creditCaps ?? (() => capsOf(film)),
  });
  t.after(async () => {
    await scheduler.close();
    journal.close();
    file.cleanup();
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let takes = 0;
  const take = () =>
    scheduler.submit({
      film: FILM,
      kind: ELEVENLABS_KIND,
      input: { lines: LINES, model: "eleven_v4", film, out: join(film, `take-${++takes}`) },
    });
  /** How many paid requests the server got. */
  const paid = () => requests.filter((r) => r.startsWith("POST ")).length;
  return { dir, film, filmJson, setCaps, journal, logs, requests, paid, scheduler, take };
}

/** The job's refusal, having sent nothing at all. */
async function refusal(s: Awaited<ReturnType<typeof setup>>): Promise<string> {
  const { job } = await s.take().done;
  assert.equal(job.status, "refused", job.reason);
  assert.deepEqual(s.requests, []);
  return job.reason ?? "";
}

describe("no cap, no paid request", () => {
  test("a film with room under its cap sends one", async (t) => {
    const s = await setup(t, { credits: { elevenlabs: 25 } });
    const { job } = await s.take().done;
    assert.equal(job.status, "done", job.reason);
    assert.equal(s.paid(), 1);
  });

  for (const credits of [undefined, {}, { "comfy-cloud": 500 }]) {
    test(`refuses caps of ${JSON.stringify(credits)}, saying what to write`, async (t) => {
      const s = await setup(t, credits ? { credits } : {});
      const reason = await refusal(s);
      assert.match(reason, /the film has no cap for elevenlabs, so nothing is sent/);
      assert.ok(reason.includes('write "budget": {"credits": {"elevenlabs": <credits>}}'), reason);
      assert.match(reason, /in its film\.json.*needs 25 elevenlabs credits/);
    });
  }

  test("a cap of 0 refuses all", async (t) => {
    const s = await setup(t, { credits: { elevenlabs: 0 } });
    assert.match(await refusal(s), /cap for elevenlabs is 0, so nothing is sent.*film\.json/);
  });

  for (const spelling of ["ElevenLabs", "eleven_labs", "eleven-labs", "ELEVENLABS "]) {
    test(`refuses a cap spelled "${spelling}", naming it`, async (t) => {
      const s = await setup(t, { credits: { [spelling]: 500 } });
      const reason = await refusal(s);
      const shown = spelling.endsWith(" ") ? `"${spelling}"` : spelling;
      assert.ok(reason.includes(`has budget.credits.${shown}, which`), reason);
      assert.ok(reason.includes("rename it to budget.credits.elevenlabs"), reason);
    });
  }

  test("names what it found instead of a cap, a look-alike letter and control codes shown", async (t) => {
    const found = { elevnlabs: 500, "\u0435levenlabs": 5, "x\u001b[2J": 1 };
    const s = await setup(t, { credits: found });
    const reason = await refusal(s);
    assert.ok(
      reason.includes(
        'under budget.credits it has only elevnlabs, "\\u0435levenlabs", "x\\u001b[2J"',
      ),
      reason,
    );
    assert.doesNotMatch(reason, /[^ -~]/);
  });

  test("refuses two spellings of one cap", async (t) => {
    const s = await setup(t, { credits: { elevenlabs: 500, ElevenLabs: 0 } });
    assert.match(await refusal(s), /two spellings of one cap.*keep only budget\.credits\.eleven/);
  });

  test("says what is already counted, and what of it may already be charged", async (t) => {
    const s = await setup(t);
    const row = { kind: ELEVENLABS_KIND, status: "failed" } as const;
    s.journal.appendJob(FILM, { ...row, id: "a", credits: 30, estimated: true });
    s.journal.appendJob(FILM, { ...row, id: "b", credits: 10 });
    assert.match(
      await refusal(s),
      /40 credits are already counted for this film; 30 of them only an estimate, which may already be charged$/,
    );
  });

  test("never asks a cap of a local job", async (t) => {
    const local: Runner = {
      kind: "fake.local",
      resources: () => ({ memGb: 1, gpu: "none" }),
      run: async () => ({ credits: 0 }),
    };
    const s = await setup(t, {
      runners: [local],
      creditCaps: () => {
        throw new Error("not to be asked");
      },
    });
    const handle = s.scheduler.submit({ film: FILM, kind: "fake.local", input: {} });
    assert.equal((await handle.done).job.status, "done");
  });
});

describe("a cap that cannot be read sends nothing", () => {
  const broken: [string, (s: Awaited<ReturnType<typeof setup>>) => void][] = [
    ["is missing", (s) => rmSync(s.filmJson)],
    ["is half written", (s) => writeFileSync(s.filmJson, '{"budget":{"credits":{"elev')],
    [
      "is a link out of the film",
      (s) => {
        const away = join(s.dir, "away.json");
        writeFileSync(away, '{"budget":{"credits":{"elevenlabs":500}}}');
        rmSync(s.filmJson);
        symlinkSync(away, s.filmJson);
      },
    ],
    ["has a cap below zero", (s) => s.setCaps({ elevenlabs: -1 })],
    ["has a cap in quotes", (s) => s.setCaps({ elevenlabs: "500" })],
    [
      "has a cap past every number",
      (s) => writeFileSync(s.filmJson, '{"budget":{"credits":{"elevenlabs":1e999}}}'),
    ],
  ];
  for (const [what, breakIt] of broken) {
    test(`when film.json ${what}`, async (t) => {
      const s = await setup(t, { credits: { elevenlabs: 500 } });
      breakIt(s);
      assert.match(await refusal(s), /cap could not be read \(.*\): nothing was sent$/);
    });
  }

  const film = { id: FILM, budget: { credits: { elevenlabs: 500 } } };
  const answers: [string, unknown, RegExp][] = [
    ["undefined", undefined, /could not be read/],
    ["{ elevenlabs: undefined }", { elevenlabs: undefined }, /elevenlabs is undefined/],
    ["{}", {}, /has no cap for elevenlabs/],
    ["a whole film", film, /the cap for id is string/],
    ["NaN", { elevenlabs: Number.NaN }, /elevenlabs is NaN/],
    ["Infinity", { elevenlabs: Number.POSITIVE_INFINITY }, /elevenlabs is Infinity/],
    ["a list", [500], /answered a list/],
    ["an inherited cap", Object.create({ elevenlabs: 500 }), /has no cap for elevenlabs/],
  ];
  for (const [what, answer, why] of answers) {
    test(`when the reader answers ${what}`, async (t) => {
      const s = await setup(t, { creditCaps: () => answer as never });
      const reason = await refusal(s);
      assert.match(reason, why);
      assert.match(reason, /nothing was (sent|taken)/);
    });
  }
});

describe("a cap is read once, and that value checked", () => {
  const sly: [string, () => object, string][] = [
    [
      "answers 0 first and 500 after",
      () => {
        let reads = 0;
        return Object.defineProperty({}, "elevenlabs", {
          enumerable: true,
          get: () => (reads++ === 0 ? 0 : 500),
        });
      },
      "is 0",
    ],
    [
      "hides the property",
      () => Object.defineProperty({}, "elevenlabs", { value: 500 }),
      "has no cap",
    ],
  ];
  for (const [what, answer, why] of sly) {
    test(`when the answer ${what}`, async (t) => {
      const s = await setup(t, { creditCaps: () => answer() as never });
      assert.ok((await refusal(s)).includes(why));
    });
  }
});

describe("the cap right before the request", () => {
  const changes: [string, (s: Awaited<ReturnType<typeof setup>>) => void, RegExp][] = [
    ["lowered", (s) => s.setCaps({ elevenlabs: 49 }), /the film's cap is 49.*was not sent/],
    ["set to 0", (s) => s.setCaps({ elevenlabs: 0 }), /is 0, so nothing is sent.*was not sent/],
    ["taken out", (s) => s.setCaps({}), /has no cap for elevenlabs.*was not sent/],
    ["misspelled", (s) => s.setCaps({ ElevenLabs: 500 }), /budget\.credits\.ElevenLabs/],
    ["half written", (s) => writeFileSync(s.filmJson, "{"), /could not be read.*nothing was sent/],
  ];
  for (const [what, change, why] of changes) {
    test(`is seen when it was ${what} while the job waited`, async (t) => {
      const both = signal();
      const answers: (() => void)[] = [];
      const s = await setup(t, {
        credits: { elevenlabs: 100 },
        speak: (text, res) => {
          answers.push(() => speak(text, res));
          if (answers.length === 2) both.fire();
        },
      });
      // Two ask at once; the third waits for its turn, past its check at submit.
      const jobs = [s.take(), s.take(), s.take()];
      await both.fired;
      change(s);
      for (const answer of answers) answer();
      const [, , third] = await Promise.all(jobs.map((j) => j.done));
      assert.equal(third?.job.status, "refused", third?.job.reason);
      assert.match(third?.job.reason ?? "", why);
      assert.equal(s.paid(), 2);
    });
  }
});

describe("what the money words say", () => {
  test("do not say to raise a cap that is above the count", async (t) => {
    const s = await setup(t, {
      credits: { elevenlabs: 20000 },
      speak: (_, res) => {
        res.writeHead(500, { "character-cost": "9999" });
        res.end();
      },
    });
    const { job } = await s.take().done;
    assert.match(job.reason ?? "", /9999 credits.*check your elevenlabs usage page$/);
    assert.doesNotMatch(job.reason ?? "", /raise/);
  });

  test("say to raise it once the count has reached it, and never to remove it", async (t) => {
    const s = await setup(t, {
      credits: { elevenlabs: 600 },
      speak: (_, res) => {
        res.writeHead(500, { "character-cost": "9999" });
        res.end();
      },
    });
    const { job } = await s.take().done;
    assert.match(job.reason ?? "", /raise budget\.credits\.elevenlabs in film\.json above the/);
    assert.doesNotMatch(job.reason ?? "", /remove/);
  });

  test("say in the log that the estimate is what is counted", async (t) => {
    const faulty: Runner = {
      kind: "fake.paid",
      provider: "elevenlabs",
      resources: () => ({ memGb: 0, gpu: "none", credits: 40 }),
      run: async () => ({ credits: Number.NaN }),
    };
    const s = await setup(t, { credits: { elevenlabs: 100 }, runners: [faulty] });
    await s.scheduler.submit({ film: FILM, kind: "fake.paid", input: {} }).done;
    assert.match(s.logs.join("\n"), /NaN; the estimate of 40 credits is what is counted$/);
  });
});

describe("a test that forgets its fake home", () => {
  test("is refused with a sentence, and nothing is asked", async (t) => {
    const s = await setup(t, {
      credits: { elevenlabs: 500 },
      env: { ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: VOICE },
    });
    const { job } = await s.take().done;
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /a test may not use .* set FRAMEVISE_HOME.*nothing was read$/);
    assert.deepEqual(s.requests, []);
  });

  test("is refused a key of its own process's environment", async (t) => {
    const before = process.env.ELEVENLABS_API_KEY;
    process.env.ELEVENLABS_API_KEY = KEY;
    t.after(() => {
      if (before === undefined) delete process.env.ELEVENLABS_API_KEY;
      else process.env.ELEVENLABS_API_KEY = before;
    });
    const home = mkdtempSync(join(tmpdir(), "fv-money-home-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const s = await setup(t, {
      credits: { elevenlabs: 500 },
      env: { ...process.env, FRAMEVISE_HOME: home, ELEVENLABS_VOICE_ID: VOICE },
    });
    const { job } = await s.take().done;
    assert.match(job.reason ?? "", /may not use a provider key of the environment/);
    assert.ok(!job.reason?.includes("FAKE"));
    assert.deepEqual(s.requests, []);
  });
});
