/** The clock of a step: what it counts, when it stands still, and what the Director reads of it. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RoomFilmResponse, StepId } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { clockOf, limitOf, timeLine } from "../../src/steps/clock.ts";
import { test } from "../helpers/spawning.ts";
import { rig } from "./rig.ts";

const START = Date.parse("2026-03-01T20:00:00.000Z");
/** `n` minutes after the film began. */
const at = (n: number) => new Date(START + n * 60_000).toISOString();

const withJournal = (work: (journal: Journal) => void) => {
  const root = mkdtempSync(join(tmpdir(), "fv-clock-"));
  const journal = openJournal(join(root, "journal.db"));
  try {
    work(journal);
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
};
const began = (journal: Journal) =>
  journal.appendHost("lio", { session: "", what: "began", at: at(0) });
const answered = (journal: Journal, step: StepId, verdict: "approve" | "changes", when: number) =>
  journal.appendDecision("lio", `lio.${step}`, { verdict, at: at(when) });
const shown = (journal: Journal, step: StepId, round: number, when: number) =>
  journal.appendStage("lio", {
    ...{ id: step, agent: "none", skill: "s", refs: [], expects: [], allowedJobs: [] },
    shown: { round, at: at(when), sheet: { say: "It." }, media: [] },
  });
/** The minutes used at minute `now`, and whether it runs. */
const read = (journal: Journal, step: StepId, now: number) => {
  const clock = clockOf(journal, "lio", step, 20, START + now * 60_000);
  return clock && [clock.used / 60, clock.limit && clock.limit / 60, clock.running];
};

test("it runs from the yes before to the first show, and stands still while the user has it", () =>
  withJournal((journal) => {
    began(journal);
    assert.deepEqual(read(journal, "intent", 3), [3, 20, true]);
    shown(journal, "intent", 1, 4);
    assert.deepEqual(read(journal, "intent", 90), [4, 20, false]);
    shown(journal, "intent", 2, 95);
    assert.deepEqual(read(journal, "intent", 99), [4, 20, false], "a message was answered");
    answered(journal, "intent", "approve", 100);
    assert.deepEqual(read(journal, "explore", 107), [7, 20, true]);
  }));

test("a round of changes counts for itself, without a limit", () =>
  withJournal((journal) => {
    began(journal);
    shown(journal, "intent", 1, 4);
    answered(journal, "intent", "changes", 30);
    assert.deepEqual(read(journal, "intent", 36), [6, undefined, true]);
    shown(journal, "intent", 2, 38);
    assert.deepEqual(read(journal, "intent", 60), [8, undefined, false]);
  }));

test("work on his comments is a round of its own, and all rounds are added up", () =>
  withJournal((journal) => {
    const row = (what: "works" | "rests", when: number) =>
      journal.appendHost("lio", { session: "", what, at: at(when) });
    const clock = (now: number, asked = false) => {
      const { used, limit, comments, all, running } =
        clockOf(journal, "lio", "intent", 20, START + now * 60_000, asked) ?? {};
      return [
        (used ?? 0) / 60,
        limit,
        comments ?? false,
        running,
        all && [all.used / 60, all.rounds],
      ];
    };
    journal.appendHost("lio", { session: "", what: "began", at: at(0), rounds: true });
    shown(journal, "intent", 1, 4);
    assert.deepEqual(clock(9, true), [4, 1200, false, false, undefined], "nobody works on it yet");
    row("works", 10);
    assert.deepEqual(clock(13, true), [3, undefined, true, true, [7, 2]]);
    row("rests", 14);
    assert.deepEqual(clock(20, true), [4, undefined, true, false, [8, 2]], "it is still to come");
    assert.deepEqual(clock(20), [4, 1200, false, false, [8, 2]], "answered in words");
    row("works", 30);
    // Filled in, it is the same round; shown again, it is his.
    shown(journal, "intent", 1, 31);
    assert.deepEqual(clock(32, true), [6, undefined, true, true, [10, 2]]);
    shown(journal, "intent", 2, 33);
    assert.deepEqual(clock(90), [4, 1200, false, false, [11, 2]]);
    answered(journal, "intent", "changes", 100);
    assert.deepEqual(clock(105), [5, undefined, false, true, [16, 3]]);
    shown(journal, "intent", 3, 105);
    row("works", 110);
    answered(journal, "intent", "approve", 112);
    assert.deepEqual(read(journal, "explore", 120), [8, 20, true], "his yes ends the round");
  }));

test("a film from before reads as it did, also with rounds of changes", () =>
  withJournal((journal) => {
    began(journal);
    shown(journal, "intent", 1, 4);
    shown(journal, "intent", 2, 9);
    answered(journal, "intent", "changes", 30);
    const { at: _, ...clock } = clockOf(journal, "lio", "intent", 20, START + 36 * 60_000) ?? {};
    assert.deepEqual(clock, { used: 360, running: true });
  }));

test("the time in which nobody works or the computer sleeps is counted out, once", () =>
  withJournal((journal) => {
    began(journal);
    const say = (what: "still" | "goes", when: number) =>
      journal.appendHost("lio", { session: "", what, at: at(when) });
    say("still", 5);
    assert.deepEqual(read(journal, "intent", 300), [5, 20, false]);
    say("goes", 400);
    assert.deepEqual(read(journal, "intent", 403), [8, 20, true]);
    say("still", 390);
    say("goes", 410);
    assert.deepEqual(read(journal, "intent", 411), [6, 20, true], "the two lie over each other");
  }));

test("a film that an earlier framevise began has no clock until its first answer", () =>
  withJournal((journal) => {
    journal.appendHost("lio", { session: "", what: "began" });
    assert.equal(read(journal, "intent", 3), undefined);
    answered(journal, "intent", "approve", 10);
    assert.deepEqual(read(journal, "explore", 12), [2, 20, true]);
  }));

test("the Director reads the time, its end, and what is to be done then", () => {
  const of = (minutes: number, state: "open" | "waiting" | "changes" = "open", limit = 20) =>
    timeLine("looks", state, {
      ...{ used: minutes * 60, running: true, at: at(0) },
      ...(limit ? { limit: limit * 60 } : {}),
    });
  assert.equal(of(3), "Time for Look: 3 of 20 minutes.");
  assert.match(of(15) ?? "", /^Time for Look: 15 of 20 minutes\. Begin nothing new/);
  assert.match(of(20) ?? "", /20 of 20 minutes\. The time is over: show what is there now/);
  assert.match(of(22) ?? "", /22 of 20 minutes\. The time is over: .*"weak"/);
  assert.match(of(12, "waiting") ?? "", /12 of 20 minutes\. The clock stands still/);
  assert.match(
    of(1, "changes", 0) ?? "",
    /the time you tell the user counts\. It took 1 minute so far\.$/,
  );
  assert.match(of(30, "open", 0) ?? "", /30 minutes so far\. The user wants no limit/);
  const clock = { used: 300, running: true, at: at(0), all: { used: 1080, rounds: 2 } };
  assert.equal(
    timeLine("looks", "waiting", { ...clock, comments: true }),
    "This round of changes has no limit of its own: the time you tell the user counts. " +
      "It took 5 minutes so far. All 2 rounds of the step together: 18 minutes.",
  );
  assert.equal(
    timeLine("looks", "waiting", { ...clock, used: 780, limit: 1800, running: false }),
    "Time for Look: 13 of 30 minutes. All 2 rounds of the step together: 18 minutes. " +
      "The clock stands still while the user has it.",
  );
});

test("film.json changes a limit or switches it off, and is told where it cannot be read", () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-limits-"));
  try {
    const say = (limits: unknown) =>
      writeFileSync(join(dir, "film.json"), JSON.stringify({ limits }));
    say({ explore: 25, cut: false });
    assert.deepEqual(limitOf(dir, "explore"), { minutes: 25 });
    assert.deepEqual(limitOf(dir, "cut"), { minutes: false });
    assert.deepEqual(limitOf(dir, "plan"), { minutes: 10 });
    say({ film: 60 });
    const { minutes, wrong } = limitOf(dir, "cut");
    assert.equal(minutes, 45);
    assert.match(wrong ?? "", /"limits" in film\.json cannot be read/);
    writeFileSync(join(dir, "film.json"), "{");
    assert.deepEqual(limitOf(dir, "cut"), { minutes: 45 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const GRACE_MS = 300;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const clockIn = async (r: Awaited<ReturnType<typeof rig>>) =>
  ((await r.app("films/lio")).body as unknown as RoomFilmResponse).clock;

test("next, show, wait and the app say the same time, also after a restart", async () => {
  const r = await rig();
  try {
    await r.begin();
    const { lines } = (await r.client.next({ film: r.dir })) as { lines: string[] };
    assert.equal(lines[1], "Time for Intent: 0 of 10 minutes.");
    const { at: read, ...clock } = (await clockIn(r)) ?? {};
    assert.deepEqual(clock, { used: 0, limit: 600, running: true });
    assert.ok(Math.abs(Date.parse(read ?? "") - Date.now()) < 5_000);

    const film = JSON.parse(readFileSync(join(r.dir, "film.json"), "utf8"));
    r.put("film.json", JSON.stringify({ ...film, limits: { intent: 30, explore: false } }));
    const now = (await r.show("intent")).lines;
    assert.ok(now.some((l) => /^Time for Intent: 0 of 30 minutes\. The clock stands/.test(l)));
    assert.equal((await clockIn(r))?.running, false);
    await r.decide("intent", { verdict: "approve", pick: "a" });
    const heard = await r.client.stepWait({ film: r.dir });
    assert.ok(heard.status === "answered");
    assert.match(heard.answer.lines.at(-1) ?? "", /^Time for Explore: 0 minutes so far/);

    await pause(1_100);
    await r.engine.stop();
    const again = await serve({ home: r.home, log: () => {}, pictureOf: async () => undefined });
    try {
      const token = readFileSync(enginePaths(r.home).token, "utf8");
      const url = `http://127.0.0.1:${again.pagePort}/room/v0/films/lio?token=${token}`;
      const { clock } = (await (await fetch(url)).json()) as RoomFilmResponse;
      assert.ok((clock?.used ?? 0) >= 1, "it began at the yes, not with the engine");
    } finally {
      await again.stop();
    }
  } finally {
    await r.close();
  }
});

test("it stands still once nobody works, and goes on with the next sign of the Director", async () => {
  const r = await rig("lio", { graceMs: GRACE_MS });
  const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
  try {
    await r.begin();
    await r.client.host({ ...main, kind: "used" });
    await pause(3 * GRACE_MS);
    assert.equal((await clockIn(r))?.running, true, "his turn goes on");
    await r.client.host({ ...main, kind: "rested", text: "Who tells it?", running: [] });
    await pause(3 * GRACE_MS);
    const still = await clockIn(r);
    assert.equal(still?.running, false);
    await pause(1_100);
    assert.equal((await clockIn(r))?.used, still?.used);
    await r.client.host({ ...main, kind: "used" });
    await pause(GRACE_MS);
    assert.equal((await clockIn(r))?.running, true);
  } finally {
    await r.close();
  }
});

test("a computer that slept while somebody worked used up no time", async () => {
  const r = await rig("lio", { graceMs: 60_000, signMs: 100, sleptMs: 1_000, lookMs: 20 });
  try {
    await r.client.newFilm({ slug: "lio", root: r.folder });
    await r.client.next({ film: r.dir });
    await pause(50);
    // Nothing in this process goes on, the engine's timers among it.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3_000);
    await pause(200);
    const clock = await clockIn(r);
    assert.ok(clock && clock.used <= 1, `${clock?.used} seconds of the 3 it slept`);
  } finally {
    await r.close();
  }
});
