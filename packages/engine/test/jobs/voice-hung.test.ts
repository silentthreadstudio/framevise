/**
 * A local voice worker that stops moving is stopped with its children, tried once more, and then
 * named in plain words; one that is slow, silent and busy is left to finish. Stand-in:
 * `children/stuck-voice.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createScheduler, localVoiceRunner, VOICE_KIND } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { scratch } from "../media/fixtures.ts";
import { holdLooks } from "../media/stand-ins.ts";
import { BUSY_MS } from "./children/stuck-voice.ts";
import { gone, IDLE } from "./helpers.ts";

const STUCK = join(import.meta.dirname, "children", "stuck-voice.ts");
const limit = { timeout: 90_000 };
const QUIET = 2_000;

const scratches: (() => void)[] = [];
after(() => {
  for (const clean of scratches) clean();
});
function folder(name: string): string {
  const made = scratch(name);
  scratches.push(made.cleanup);
  return made.dir;
}

const tmp = folder("fv-voice-hung-");
holdLooks(tmp);

/** One voice job whose worker is the stand-in doing `how`. */
async function voice(how: string) {
  const film = folder("fv-voice-film-");
  writeFileSync(join(tmp, "settings.json"), "{}");
  for (const file of ["pids", "hung", "up"]) rmSync(join(tmp, file), { force: true });
  const runner = localVoiceRunner({
    quietMs: QUIET,
    command: (argv) => [process.execPath, STUCK, tmp, how, ...argv.slice(argv.indexOf("--in") - 1)],
  });
  const journal = openJournal(join(folder("fv-voice-home-"), "journal.db"));
  const logs: string[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [runner],
    machine: { memBudgetGb: 11 },
    headroom: IDLE,
    log: (m) => logs.push(m),
  });
  const started = performance.now();
  try {
    const input = {
      dir: film,
      take: "kokoro-1",
      lines: ["Debounce your search box."],
      voice: "af_heart",
      speed: 1,
      settings: "a".repeat(64),
    };
    const { job } = await scheduler.submit({ film: "a", kind: VOICE_KIND, input }).done;
    const pids = readFileSync(join(tmp, "pids"), "utf8").trim().split("\n").map(Number);
    for (const pid of pids) assert.equal(await gone(pid), true, `${pid} is still there`);
    const left = readdirSync(join(film, "voice"));
    return { job, logs, pids, left, film, ms: performance.now() - started };
  } finally {
    await scheduler.close();
    journal.close();
  }
}

const stops = (logs: string[]) => logs.filter((l) => /stopped answering/.test(l)).length;

describe("a local voice worker that stops moving", () => {
  for (const [task, doing] of [
    ["speak", "speaking the lines"],
    ["align", "finding the words"],
  ]) {
    test(`twice while ${doing} is stopped with its child and told plainly`, limit, async () => {
      const ended = await voice(`${task}:stuck`);
      assert.equal(ended.job.status, "failed");
      assert.equal(
        ended.job.reason,
        `the voice stopped working twice while ${doing}, and was stopped, so no take was made: ` +
          "try again; if it happens again, restart framevise",
      );
      assert.equal(stops(ended.logs), 2);
      // Both tries of `task`, each a parent and a child; align has the speak before them.
      assert.equal(ended.pids.length, task === "speak" ? 4 : 6);
      assert.deepEqual(ended.left, []);
    });

    test(`once while ${doing} makes the take on the second try`, limit, async () => {
      const ended = await voice(`${task}:once`);
      assert.equal(ended.job.status, "done", ended.job.reason);
      assert.equal(stops(ended.logs), 1);
      assert.equal(ended.pids.length, 6);
      assert.deepEqual(ended.left, ["kokoro-1"]);
      assert.deepEqual(readdirSync(join(ended.film, "voice/kokoro-1")).sort(), [
        "take.wav",
        "words.json",
      ]);
    });
  }

  test("is not one that is slow, silent and busy", limit, async () => {
    const ended = await voice("busy");
    assert.equal(ended.job.status, "done", ended.job.reason);
    assert.equal(stops(ended.logs), 0);
    assert.equal(ended.pids.length, 4);
    // Both tasks took more than the limit.
    assert.ok(ended.ms > 2 * BUSY_MS && BUSY_MS > 2 * QUIET, `${ended.ms}`);
    assert.ok(existsSync(join(ended.film, "voice/kokoro-1/take.wav")));
  });
});
