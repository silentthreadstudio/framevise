/** Who works on a film: its page and the list of films say the same, and "nobody" only for sure. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { RoomFilmResponse, RoomFilmsResponse, RoomWho } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { type Clock, once, stillClock } from "../helpers/clock.ts";
import { test } from "../helpers/spawning.ts";
import { rig } from "./rig.ts";

const GRACE_MS = 400;

test("a helper called back is at work until it stops, and then nobody is, after a while", async () => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  const url = `http://127.0.0.1:${r.engine.pagePort}/room/v0/events?token=${r.token}`;
  const stream = (await fetch(url)).body?.getReader();
  let heard = "";
  const listening = (async () => {
    for (;;) {
      const { value, done } = (await stream?.read()) ?? { done: true };
      if (done) return;
      heard += new TextDecoder().decode(value);
    }
  })().catch(() => {});
  try {
    await r.begin();
    await r.through("intent");
    await r.host.opened("fv-explore");
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    const helper = { ...main, who: "helper" as const, helper: "h1", agent: "fv-scout" };
    const rests = (running: { id: string; agent: string }[]) =>
      r.client.host({ ...main, kind: "rested", text: "I wait.", running });
    /** What the page says, and the list with it. */
    const seen = async () => {
      const { work, who } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
      const { films } = (await r.app("films")).body as unknown as RoomFilmsResponse;
      assert.equal(work?.away, films[0]?.away, "the page and the list say the same");
      assert.deepEqual(who, films[0]?.who);
      assert.equal(who?.state, work?.away ? "unheard" : "working");
      const busy = work?.helpers.filter(({ state }) => state === "working") ?? [];
      return [work?.away ?? false, ...busy.map(({ agent, task }) => `${agent}: ${task}`)];
    };
    const may = (tool: string, input: Record<string, string>, call: string) =>
      r.client.host({ ...main, kind: "may", tool, input, call });

    const prompt = "Video: lio\nLook.";
    await may("Agent", { subagent_type: "fv-scout", description: "Songs", prompt }, "t1");
    await r.client.host({ ...main, kind: "called", call: "t1", started: "h1", ended: false });
    await r.client.host({ ...helper, kind: "ended" });
    await may("SendMessage", { to: "h1", summary: "Quieter songs", message: prompt }, "t2");
    await rests([{ id: "h1", agent: "fv-scout" }]);
    await clock.pass(2 * GRACE_MS);
    assert.deepEqual(await seen(), [false, "fv-scout: Quieter songs"], "with nobody listening");

    // It ends, and goes on with a message that waited: no call tells of it.
    await r.client.host({ ...helper, kind: "ended" });
    await rests([{ id: "h1", agent: "fv-scout" }]);
    await clock.pass(2 * GRACE_MS);
    assert.deepEqual(await seen(), [false, "fv-scout: Quieter songs"], "called by nobody");

    await r.client.host({ ...helper, kind: "ended" });
    await rests([]);
    assert.deepEqual(await seen(), [false], "not said at once");
    heard = "";
    await clock.pass(2 * GRACE_MS);
    const told = /"type":"work","film":"lio"/;
    await once(
      () => heard,
      (now) => told.test(now),
      "the app is told when it is sure",
    );
    assert.deepEqual(await seen(), [true]);
    await r.client.host({ ...main, kind: "rested", running: [], closed: true });
    assert.deepEqual(await seen(), [true], "closing it changes nothing");

    await r.client.host({ ...main, kind: "used" });
    assert.deepEqual(await seen(), [false], "his turn goes on");
    await r.client.host({ ...main, kind: "used", pid: 2 ** 30 });
    assert.deepEqual(await seen(), [true], "his host has ended");
  } finally {
    clock.stop();
    await stream?.cancel();
    await listening;
    await r.close();
  }
});

test("a Director whose host stopped him does not work, and the app knows why at once", async () => {
  const r = await rig("lio");
  try {
    await r.begin();
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    const seen = async () => {
      const { who, work } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
      return [who?.state, who?.host, who?.stopped, work?.away];
    };
    await r.client.host({ ...main, kind: "used" });
    assert.deepEqual(await seen(), ["working", "claude", undefined, undefined]);
    const stopped = "API Error:\n  Rate limit reached";
    await r.client.host({ ...main, kind: "rested", stopped });
    const now = ["unheard", "claude", "API Error: Rate limit reached", true];
    assert.deepEqual(await seen(), now);
    await r.client.hostListen({ session: "s1", maxMs: 50 });
    assert.deepEqual(await seen(), now, "one that listens was stopped all the same");
    await r.client.host({ ...main, kind: "used" });
    assert.deepEqual(await seen(), ["working", "claude", undefined, undefined]);
  } finally {
    await r.close();
  }
});

/** A film whose host tells nothing, as in OpenCode: only commands, files and a wait. */
const unhooked = async (
  work: (r: Rig, who: () => Promise<RoomWho | undefined>, clock: Clock) => Promise<void>,
) => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS, signMs: 4 * GRACE_MS });
  try {
    await r.client.newFilm({ slug: "lio", root: r.folder });
    await work(
      r,
      async () => {
        const { who } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
        const { films } = (await r.app("films")).body as unknown as RoomFilmsResponse;
        assert.equal(who?.state, films[0]?.who?.state, "the page and the list say the same");
        return who;
      },
      clock,
    );
  } finally {
    clock.stop();
    await r.close();
  }
};
type Rig = Awaited<ReturnType<typeof rig>>;
/** Whether a wait holds for the film's answer, as the app is told. */
const holds = async (r: Rig) =>
  ((await r.app("films/lio")).body as unknown as RoomFilmResponse).work?.director === "resting";

test("without hooks, a step on screen is his while somebody waits, and unheard when nobody does", () =>
  unhooked(async (r, who, clock) => {
    const { shown } = await r.show("intent");
    assert.equal((await who())?.state, "yours", "shown a moment ago");
    const waiting = r.client.stepWait({ film: r.dir, maxMs: 5 * GRACE_MS });
    // It ends with nothing, as each of its rounds does.
    assert.deepEqual(await clock.until(waiting), { status: "pending" });
    assert.deepEqual(await who(), { state: "yours", since: shown.at });
  }));

test("without hooks and without a wait, his answer is told as unheard until a command comes", () =>
  unhooked(async (r, who, clock) => {
    await r.show("intent");
    await clock.pass(2 * GRACE_MS);
    assert.equal((await who())?.state, "unknown", "the Director may still begin to wait");
    await clock.pass(4 * GRACE_MS);
    assert.equal((await who())?.state, "unheard");
    const { body } = await r.decide("intent", { verdict: "approve", pick: "a" });
    await clock.pass(2 * GRACE_MS);
    const at = (body as { decision?: { at: string } }).decision?.at;
    const after = await who();
    assert.equal(after?.state, "unheard");
    assert.ok(Math.abs(Date.parse(after?.since ?? "") - Date.parse(at ?? "")) < 1_000);
    const { work } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
    assert.equal(work?.away, true, "it goes on in the chat");

    await r.client.next({ film: r.dir });
    assert.equal((await who())?.state, "working");
  }));

test("a wait that was ended while it held hears nothing", () =>
  unhooked(async (r, who, clock) => {
    await r.show("intent");
    const { socket } = enginePaths(r.home);
    const body = JSON.stringify({ film: r.dir, maxMs: 20_000 });
    const url = "http://localhost/v0/steps/wait";
    const waiting = spawn("curl", ["-s", "--unix-socket", socket, "-d", body, url]);
    await once(() => holds(r), Boolean, "the wait holds");
    await clock.pass(2 * GRACE_MS);
    assert.equal((await who())?.state, "yours");
    waiting.kill("SIGKILL");
    await once(
      () => holds(r),
      (still) => !still,
      "the wait ends",
    );
    // Longer than a wait takes to ask again.
    await clock.pass(5_000 + GRACE_MS);
    assert.equal((await who())?.state, "unheard");
    await r.decide("intent", { verdict: "approve", pick: "a" });
    await clock.pass(2 * GRACE_MS);
    assert.equal((await who())?.state, "unheard");
  }));

test("without hooks, files and commands say that somebody works, and silence says nothing", () =>
  unhooked(async (r, who, clock) => {
    await r.show("intent");
    const waiting = r.client.stepWait({ film: r.dir, maxMs: 5_000 });
    await once(() => holds(r), Boolean, "the wait holds");
    await r.decide("intent", { verdict: "approve", pick: "a" });
    assert.equal((await waiting).status, "answered");
    assert.equal((await who())?.state, "working", "it has the answer");
    await clock.pass(5 * GRACE_MS);
    const { state, since } = (await who()) ?? {};
    assert.equal(state, "unknown", "never that nobody works");

    r.put("research/rain.png", "a picture");
    const soon = new Date(Date.now() + 100);
    utimesSync(join(r.dir, "research/rain.png"), soon, soon);
    await clock.pass(GRACE_MS + 100);
    const now = await who();
    assert.deepEqual(
      [now?.state, now?.file, now?.agent],
      ["working", "research/rain.png", undefined],
    );
    assert.ok(Date.parse(now?.since ?? "") > Date.parse(since ?? ""));
  }));

test("an answer that nobody heard is still unheard after the engine starts again", async () => {
  const r = await rig("lio");
  await r.client.newFilm({ slug: "lio", root: r.folder });
  await r.through("intent");
  await r.engine.stop();
  const again = await serve({ home: r.home, log: () => {}, graceMs: 0, signMs: 1 });
  try {
    const token = readFileSync(enginePaths(r.home).token, "utf8");
    const reply = await fetch(
      `http://127.0.0.1:${again.pagePort}/room/v0/films/lio?token=${token}`,
    );
    const { who } = (await reply.json()) as RoomFilmResponse;
    assert.equal(who?.state, "unheard");
  } finally {
    await again.stop();
    await r.close();
  }
});

test("with hooks, an answer given after the turn was over is never told as work", async () => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  try {
    await r.begin();
    await r.show("intent");
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    await r.client.host({ ...main, kind: "used" });
    await r.client.host({ ...main, kind: "rested", running: [] });
    await r.decide("intent", { verdict: "approve", pick: "a" });
    const state = async () =>
      ((await r.app("films/lio")).body as unknown as RoomFilmResponse).who?.state;
    assert.equal(await state(), "unknown");
    await clock.pass(2 * GRACE_MS);
    assert.equal(await state(), "unheard");
  } finally {
    clock.stop();
    await r.close();
  }
});

test("while he waits for what he wrote, the step on screen says who works on it", async () => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  const url = `http://127.0.0.1:${r.engine.pagePort}/room/v0/events?token=${r.token}`;
  const stream = (await fetch(url)).body?.getReader();
  try {
    await r.begin();
    await r.through("intent");
    await r.show("explore");
    const state = async () => {
      const { who } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
      return [who?.state, who?.agent];
    };
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    await r.client.host({ ...main, kind: "rested", running: [] });
    assert.equal((await state())[0], "yours");
    const { body } = await r.app("messages", {
      ...{ film: "lio", id: "m-1", notes: [{ text: "One more song?" }] },
    });
    const [note] = body.notes as { id: string }[];
    await r.client.host({ ...main, kind: "used" });
    assert.deepEqual(await state(), ["working", "fv-director"]);
    const words = "I look for one.";
    await r.client.stepAnswer({ film: r.dir, note: note?.id, words, now: true });
    let heard = "";
    while (!heard.includes('"type":"talk"')) {
      const { value, done } = (await stream?.read()) ?? { done: true };
      assert.ok(!done, "the app is told of the answer");
      heard += new TextDecoder().decode(value);
    }
    assert.match(heard, /I look for one\./);
    await r.host.opened("fv-explore");
    const input = { subagent_type: "fv-scout", description: "Song", prompt: "Video: lio\nLook." };
    const call = { ...main, kind: "may" as const, tool: "Agent", input, call: "t1" };
    assert.equal((await r.client.host(call)).deny, undefined);
    await r.client.host({ ...main, kind: "called", call: "t1", started: "h1", ended: false });
    assert.deepEqual(await state(), ["working", "fv-scout"]);
    await r.client.host({ ...main, who: "helper", helper: "h1", agent: "fv-scout", kind: "ended" });
    await r.client.stepAnswer({ film: r.dir, note: note?.id, words: "None is better." });
    await r.client.host({ ...main, kind: "rested", running: [] });
    assert.equal((await state())[0], "yours");
  } finally {
    clock.stop();
    await stream?.cancel();
    await r.close();
  }
});
