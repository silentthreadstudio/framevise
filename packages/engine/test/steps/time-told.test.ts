/** The Director hears that the time of a step ends, once each, by the way of the user's notes. */
import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import { type Engine, serve } from "../../src/api/index.ts";
import { clientOn, type EngineClient } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { openJournal } from "../../src/journal/index.ts";
import { type Clock, stillClock } from "../helpers/clock.ts";
import { test } from "../helpers/spawning.ts";
import { rig } from "./rig.ts";

const GRACE_MS = 200;
let r: Awaited<ReturnType<typeof rig>>;
let engine: Engine;
let clock: Clock;
let client: EngineClient;

/** The engine starts again, and Explore, which may take 15 minutes, was opened `minutes` ago. */
const openedAgo = async (minutes?: number) => {
  await engine.stop();
  if (minutes !== undefined) {
    const journal = openJournal(enginePaths(r.home).journal);
    const at = new Date(Date.now() - minutes * 60_000).toISOString();
    journal.appendDecision("lio", "lio.intent", { verdict: "approve", pick: "a", at });
    journal.close();
  }
  const quiet = { log: () => {}, pictureOf: async () => undefined, tools: { list: [] } };
  engine = await serve({ home: r.home, graceMs: GRACE_MS, ...quiet });
  client = clientOn(enginePaths(r.home));
  // Node still holds a connection to the engine that stopped, in this same process.
  await client.info().catch(() => {});
};
beforeEach(async () => {
  clock = stillClock();
  r = await rig();
  engine = r.engine;
  await r.begin();
  await r.through("intent");
  await r.host.opened("fv-explore");
});
afterEach(async () => {
  clock.stop();
  await engine.stop();
  await r.close();
});

const main = () => ({ session: "s1", who: "main" as const, cwd: r.folder, reads: true as const });
/** The Director is about to use a tool. */
const may = (tool: string, input: object, more = {}) =>
  client.host({ ...main(), kind: "may", tool, input: { ...input }, ...more });
const arrived = (notes: string[] = []) => client.host({ ...main(), kind: "handed", notes });
/** The first of its calls wakes the clock, which stood still while the engine was away. */
const works = async () => {
  await client.host({ ...main(), kind: "used" });
  await clock.pass(100);
};
const ENDS =
  "Video lio. Step: Explore.\nTime for Explore: 11 of 15 minutes. Begin nothing new: put together what is ready, and show it in time.";

test("at two thirds it comes with his next call, not to a helper, and once, also after a restart", async () => {
  await openedAgo(3);
  await works();
  assert.deepEqual(await may("Read", {}), {}, "there is time");

  await openedAgo(11);
  // The clock runs from his first call on, which may bring it already: it is not told as arrived.
  const first = await client.host({ ...main(), kind: "used" });
  if (!first.say) await clock.pass(100);
  const helper = { ...main(), who: "helper" as const, helper: "h1" };
  assert.deepEqual(await client.host({ ...helper, kind: "may", tool: "Read", input: {} }), {});
  const { say, notes, deny } = first.say ? first : await may("Read", {});
  assert.equal(say, ENDS);
  assert.equal(deny, undefined);
  await arrived(notes);
  assert.deepEqual(await may("Read", {}), {});
  await openedAgo();
  await works();
  assert.deepEqual(await may("Read", {}), {}, "after a restart");
});

test("it wakes a Director at rest while a helper works, and leaves one alone where nobody does", async () => {
  await openedAgo(16);
  const prompt = "Video: lio\nLook.";
  await client.host({ ...main(), kind: "opened", skill: "fv-explore" });
  // The call itself is let through: at the limit nothing is refused.
  const call = await may(
    "Agent",
    { subagent_type: "fv-scout", description: "Songs", prompt },
    { call: "t1" },
  );
  assert.equal(call.deny, undefined);
  await client.host({ ...main(), kind: "called", call: "t1", started: "h1", ended: false });
  const rests = (running: { id: string }[]) =>
    client.host({ ...main(), kind: "rested", text: "I wait.", running });
  await rests([{ id: "h1" }]);
  const woken = await clock.until(client.hostListen({ session: "s1", maxMs: 20_000 }));
  assert.ok(woken.status === "notes", JSON.stringify(woken));
  assert.match(woken.say, /Time for Explore: 16 of 15 minutes\. The time is over: show what/);
  await arrived(woken.notes);
  const next = await clock.until(client.hostListen({ session: "s1", maxMs: 500 }));
  assert.equal(next.status, "pending", "once");
});

test("a Director who asked the user something and rests is not woken", async () => {
  await openedAgo(16);
  await client.host({ ...main(), kind: "rested", text: "Who tells it?", running: [] });
  const heard = await clock.until(client.hostListen({ session: "s1", maxMs: 5 * GRACE_MS }));
  assert.equal(heard.status, "pending");
  await works();
  assert.match((await may("Read", {})).say ?? "", /The time is over/, "it comes when he goes on");
});

test("who asks with next has it, and neither next nor show says it twice", async () => {
  await openedAgo(16);
  assert.deepEqual(await may("Bash", { command: "framevise next" }), {});
  const { lines } = (await client.next({ film: r.dir })) as { lines: string[] };
  assert.match(lines[1] ?? "", /16 of 15 minutes\. The time is over/);
  await works();
  assert.deepEqual(await may("Read", {}), {});
});

test("without a host that brings notes, wait --notes ends with it, and it holds no show back", async () => {
  await openedAgo(16);
  await client.next({ film: r.dir, role: "fv-scout" });
  await clock.pass(100);
  const said = await clock.until(client.stepWait({ film: r.dir, notes: true, maxMs: 5_000 }));
  assert.ok(said.status === "notes", JSON.stringify(said));
  assert.match(said.say, /16 of 15 minutes\. The time is over/);
  const again = await clock.until(client.stepWait({ film: r.dir, notes: true, maxMs: 300 }));
  assert.equal(again.status, "pending");

  await openedAgo(12);
  await client.next({ film: r.dir, role: "fv-scout" });
  await clock.pass(100);
  r.sheet("explore");
  await client.stepShow({ film: r.dir, step: "explore" });
});
