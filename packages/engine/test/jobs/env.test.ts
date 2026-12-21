/**
 * No job process is given a secret: not by either process adapter, with or without an environment
 * from the job, and not by the HyperFrames runner. Fake values only; nothing here reads or prints
 * the real environment's.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createScheduler, HYPERFRAMES_KIND, hyperframesRunner } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { IDLE, SPAWNS } from "./helpers.ts";

const FAKE = {
  ELEVENLABS_API_KEY: "sk_FAKEKEY0123456789abcdef",
  ELEVENLABS_VOICE_ID: "Vq7FakeVoiceId99XyZ",
};

/** No secret name is in a child's environment, and `arrived` is. */
function assertEnv(env: Record<string, string>, arrived: Record<string, string>): void {
  for (const name of Object.keys(FAKE)) assert.ok(!(name in env), `${name} reached the child`);
  for (const [name, value] of Object.entries(arrived)) {
    assert.ok(env[name] === value, `${name} did not reach the child`);
  }
}

/**
 * Run in an engine of its own, started with the fake secrets: `Bun.spawn` with no environment
 * hands on the one its process started with, which setting `process.env` here would not change.
 * Starts one child with no environment and one with the engine's own passed back, and prints both.
 */
const ENGINE = `
const print = [process.execPath, "-e", "console.log(JSON.stringify(process.env))"];
import(process.env.FV_ADAPTER).then(async ({ spawn }) => {
  const seen = [];
  for (const env of [undefined, { ...process.env, FV_JOB: "job" }]) {
    let out = "";
    await spawn(print, { ...(env ? { env } : {}), onLine: (line) => (out += line) }).exited;
    seen.push(JSON.parse(out));
  }
  console.log(JSON.stringify(seen));
});
`;

describe("job processes get no secret", () => {
  for (const { name } of SPAWNS) {
    test(`through the ${name} adapter`, () => {
      const base = { PATH: process.env.PATH ?? "", HOME: tmpdir(), FV_KEPT: "kept" };
      const adapter = join(import.meta.dirname, "..", "..", "src", "jobs", "proc", `${name}.ts`);
      const out = execFileSync(process.execPath, ["-e", ENGINE], {
        env: { ...base, ...FAKE, FV_ADAPTER: pathToFileURL(adapter).href },
        encoding: "utf8",
      });
      const [inherited, passed] = JSON.parse(out);
      assertEnv(inherited, base);
      assertEnv(passed, { ...base, FV_JOB: "job" });
    });
  }

  test("through the HyperFrames runner", async (t) => {
    const before = Object.keys(FAKE).map((name) => [name, process.env[name]] as const);
    Object.assign(process.env, FAKE);
    const dir = mkdtempSync(join(tmpdir(), "fv-env-"));
    const file = join(dir, "env.json");
    const journalFile = tempJournal();
    const journal = openJournal(journalFile.path);
    // In place of the CLI: writes its environment and fails the render.
    const print = `require("node:fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(process.env)); process.exit(1)`;
    const scheduler = createScheduler({
      journal,
      runners: [hyperframesRunner({ cli: () => [process.execPath, "-e", print, "--"] })],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
    });
    t.after(async () => {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await scheduler.close();
      journal.close();
      journalFile.cleanup();
      rmSync(dir, { recursive: true, force: true });
    });
    await scheduler.submit({
      film: "f",
      kind: HYPERFRAMES_KIND,
      input: {
        project: dir,
        runners: { hyperframes: "0.10.49" },
        fps: 30,
        from: 0,
        to: 1,
        frames: join(dir, "16x9"),
      },
    }).done;
    assertEnv(JSON.parse(readFileSync(file, "utf8")), {
      PATH: process.env.PATH ?? "",
      HYPERFRAMES_NO_TELEMETRY: "1",
    });
  });
});
