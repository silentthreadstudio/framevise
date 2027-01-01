/** Notes that the user writes while the team works: they reach the Director once, and no step opens. */
import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import type { HostAnswer, Note, RoomFilmResponse, RoomFilmsResponse } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { test } from "../helpers/spawning.ts";
import { refusal, rig } from "./rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  r = await rig("lio", { graceMs: 0 });
  await r.begin();
  await r.through("intent");
  await r.host.opened("fv-explore");
});
afterEach(() => r.close());

const main = () => ({ session: "s1", who: "main" as const, cwd: r.folder, reads: true as const });
/** The Director runs `command`, in a host whose agent reads the answer. */
const runs = (command = "framevise next"): Promise<HostAnswer> =>
  r.client.host({ ...main(), kind: "may", tool: "Bash", input: { command } });
const arrived = (notes: string[] = []) => r.client.host({ ...main(), kind: "handed", notes });
const write = async (text: string, more = {}) => {
  const { status, body } = await r.app("notes", { film: "lio", text, ...more });
  assert.equal(status, 200, JSON.stringify(body));
  return body as unknown as Note;
};
const detail = async () => (await r.app("films/lio")).body as unknown as RoomFilmResponse;
const reads = async () => (await detail()).notes.map((n) => [n.text, n.read !== undefined]);

test("notes come with the Director's next call, once and in order, and are read when they arrived", async () => {
  await write("Make the snail\n  braver.");
  await write("Start at the eyes", { at: { step: "intent", round: 1, answer: "b" } });
  // Neither a helper nor a host that drops what is said gets them.
  const helper = { ...main(), who: "helper" as const, helper: "h1", kind: "may" as const };
  assert.deepEqual(await r.client.host({ ...helper, tool: "Read", input: {} }), {});
  assert.equal(await r.host.bash("framevise next"), "");

  const { say = "", notes } = await runs();
  assert.match(say, /Make the snail\n {2}braver\.[\s\S]*Intent, .*on b: Way b: Start at the eyes/);
  assert.equal(notes?.length, 2);
  assert.ok(
    (await reads()).every(([, read]) => read === false),
    "sent, and not read yet",
  );
  assert.equal((await runs()).notes, undefined, "on their way: a second call does not get them");
  await arrived(notes);
  assert.deepEqual(await reads(), [
    ["Make the snail\n  braver.", true],
    ["Start at the eyes", true],
  ]);
  assert.equal((await runs()).notes, undefined);
});

test("a note wakes a Director at rest, and the app can tell who listens", async () => {
  const director = async () => (await detail()).work?.director;
  /** The list of films says it too, for the line under the film's name. */
  const away = async () =>
    ((await r.app("films")).body as unknown as RoomFilmsResponse).films[0]?.away;
  assert.equal(await director(), "away");
  assert.equal(await away(), true);
  await runs();
  assert.equal(await director(), "working");
  assert.equal(await away(), undefined);
  await r.client.host({ ...main(), kind: "rested", text: "Two helpers are looking." });
  assert.equal(await director(), "away", "its turn is over and nothing listens");

  const first = r.client.hostListen({ session: "s1" });
  while ((await director()) !== "resting") await new Promise((done) => setTimeout(done, 10));
  await write("Slower.");
  const woken = await first;
  assert.ok(woken.status === "notes" && /: Slower\./.test(woken.say), JSON.stringify(woken));
  await arrived(woken.notes);
  assert.deepEqual(await reads(), [["Slower.", true]]);

  const second = r.client.hostListen({ session: "s1" });
  while ((await director()) !== "resting") await new Promise((done) => setTimeout(done, 10));
  await runs();
  assert.deepEqual(await second, { status: "over" });
  // Its process is gone, as when Claude Code was ended.
  await r.client.host({ ...main(), kind: "used", pid: 2 ** 30 });
  assert.equal(await director(), "away");
});

test("a note is no yes, and is handed over before the step is shown", async () => {
  r.sheet("explore");
  await write("yes, take a");
  const held = await runs("framevise show explore");
  assert.match(held.deny ?? "", /Nothing was shown yet[\s\S]*yes, take a/);
  await arrived(held.notes);
  assert.deepEqual(await runs("framevise show explore"), {});
  await r.client.stepShow({ film: r.dir, step: "explore" });
  assert.match(await refusal(r.yes("explore", "yes, take a", { pick: "a" })), /never wrote/);
  // It is no part of the answer to what was shown, either.
  assert.equal((await r.decide("explore", { verdict: "changes" })).status, 422);
  assert.equal((await write("On what is shown")).to, undefined);
});

test("a note that nobody read is handed over after the engine starts again", async () => {
  await write("Rain at the end.");
  await runs(); // answered, and never told as arrived
  await r.engine.stop();
  const again = await serve({ home: r.home, log: () => {} });
  try {
    const client = clientOn(enginePaths(r.home));
    // Node still holds a connection to the engine that stopped, in this same process.
    await client.info().catch(() => {});
    const ask = { ...main(), kind: "used" as const };
    const { say, notes = [] } = await client.host(ask);
    assert.match(say ?? "", /Rain at the end\./);
    await client.host({ ...main(), kind: "handed", notes });
    assert.deepEqual(await client.host(ask), {});
  } finally {
    await again.stop();
  }
});

test("a note's place has to be there: a file of the team, or something that was shown", async () => {
  r.put("tried/wave.mp4", "a clip");
  const { where } = await write("Here", {
    time: 2,
    at: { step: "explore", file: "tried/wave.mp4" },
  });
  assert.deepEqual(where, { time: 2, at: { step: "explore", file: "tried/wave.mp4" } });
  const status = async (at: object) =>
    (await r.app("notes", { film: "lio", text: "Here", at })).status;
  assert.equal(await status({ step: "explore", file: "film.json" }), 422);
  assert.equal(await status({ step: "intent", round: 4, answer: "a" }), 422);
  assert.equal(await status({ step: "looks" }), 409);
});

test("without a host that brings them, the Director's own commands hand the notes over, once", async () => {
  const wait = () => r.client.stepWait({ film: r.dir, notes: true, maxMs: 20_000 });
  const { lines = [] } = (await r.client.next({ film: r.dir })) as { lines?: string[] };
  assert.match(lines.join("\n"), /keep framevise wait --notes running/);

  const waiting = wait();
  while ((await detail()).work?.director !== "resting")
    await new Promise((next) => setImmediate(next));
  await write("Make the snail braver.");
  const first = await waiting;
  assert.ok(first.status === "notes" && /snail braver\./.test(first.say), JSON.stringify(first));
  assert.deepEqual(await reads(), [["Make the snail braver.", true]]);

  // Written while nothing waited: it holds what is shown back, one time.
  await write("Start at the eyes.");
  r.sheet("explore");
  const show = () => r.client.stepShow({ film: r.dir, step: "explore" });
  assert.match(await refusal(show()), /Nothing was shown yet[\s\S]*Start at the eyes\./);
  await show();
  const none = await r.client.stepWait({ film: r.dir, notes: true, maxMs: 20 });
  assert.deepEqual(none, { status: "pending" });

  await runs();
  assert.match(await refusal(wait()), /come to you by themselves/);
});
