/** "Nobody works on it": the page of a film and the list of films say the same, and only for sure. */
import assert from "node:assert/strict";
import type { RoomFilmResponse, RoomFilmsResponse } from "@framevise/spec";
import { test } from "../helpers/spawning.ts";
import { rig } from "./rig.ts";

const GRACE_MS = 400;

test("a helper called back is at work until it stops, and then nobody is, after a while", async () => {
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
      const { work } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
      const { films } = (await r.app("films")).body as unknown as RoomFilmsResponse;
      assert.equal(work?.away, films[0]?.away, "the page and the list say the same");
      const busy = work?.helpers.filter(({ state }) => state === "working") ?? [];
      return [work?.away ?? false, ...busy.map(({ agent, task }) => `${agent}: ${task}`)];
    };
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const may = (tool: string, input: Record<string, string>, call: string) =>
      r.client.host({ ...main, kind: "may", tool, input, call });

    const prompt = "Video: lio\nLook.";
    await may("Agent", { subagent_type: "fv-scout", description: "Songs", prompt }, "t1");
    await r.client.host({ ...main, kind: "called", call: "t1", started: "h1", ended: false });
    await r.client.host({ ...helper, kind: "ended" });
    await may("SendMessage", { to: "h1", summary: "Quieter songs", message: prompt }, "t2");
    await rests([{ id: "h1", agent: "fv-scout" }]);
    await pause(2 * GRACE_MS);
    assert.deepEqual(await seen(), [false, "fv-scout: Quieter songs"], "with nobody listening");

    // It ends, and goes on with a message that waited: no call tells of it.
    await r.client.host({ ...helper, kind: "ended" });
    await rests([{ id: "h1", agent: "fv-scout" }]);
    await pause(2 * GRACE_MS);
    assert.deepEqual(await seen(), [false, "fv-scout: Quieter songs"], "called by nobody");

    await r.client.host({ ...helper, kind: "ended" });
    await rests([]);
    assert.deepEqual(await seen(), [false], "not said at once");
    heard = "";
    await pause(2 * GRACE_MS);
    assert.match(heard, /"type":"work","film":"lio"/, "the app is told when it is sure");
    assert.deepEqual(await seen(), [true]);
    await r.client.host({ ...main, kind: "rested", running: [], closed: true });
    assert.deepEqual(await seen(), [true], "closing it changes nothing");

    await r.client.host({ ...main, kind: "used" });
    assert.deepEqual(await seen(), [false], "his turn goes on");
    await r.client.host({ ...main, kind: "used", pid: 2 ** 30 });
    assert.deepEqual(await seen(), [true], "his host has ended");
  } finally {
    await stream?.cancel();
    await listening;
    await r.close();
  }
});
