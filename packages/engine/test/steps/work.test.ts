/** The work at hand in the room: who works on what, the Director's last words, the newest files. */
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { RoomWork } from "@framevise/spec";
import type { HostRow } from "../../src/journal/index.ts";
import { helpersIn, stateOf } from "../../src/steps/work.ts";
import { png, rig } from "./rig.ts";

test("the room shows Explore at work: helpers, last words and newest files", async () => {
  const r = await rig();
  try {
    await r.begin();
    await r.through("intent");
    await r.host.opened("fv-explore");
    const main = { session: "s1", who: "main" as const, cwd: r.folder };
    const call = (id: string, agent: string, description: string) => {
      const input = { subagent_type: agent, description, prompt: "Video: lio\nLook." };
      return r.client
        .host({ ...main, kind: "may", tool: "Agent", input, call: id })
        .then((answer) => assert.deepEqual(answer, {}));
    };
    await call("t1", "fv-researcher", "How rain falls");
    await call("t2", "fv-scout", "Songs of rain");
    await r.client.host({ ...main, kind: "called", call: "t1", started: "h1", ended: false });
    await r.client.host({ ...main, kind: "ended", who: "helper", helper: "h1" });
    // An agent of the host's own, which the Director never called.
    await r.client.host({ ...main, kind: "ended", who: "helper", helper: "x", agent: "" });
    await r.client.host({ ...main, kind: "rested", text: "Two helpers are looking." });
    for (let i = 1; i <= 9; i++) {
      r.put(`tried/frames/f-${i}.png`, png());
      utimesSync(join(r.dir, `tried/frames/f-${i}.png`), i, i);
    }
    r.put("research/rain.mp4", "a clip");
    r.put("research/notes.md", "# notes");

    const work = (await r.app("films/lio")).body.work as RoomWork;
    assert.deepEqual(
      work.helpers.map(({ agent, task, state }) => [agent, task, state]),
      [
        ["fv-scout", "Songs of rain", "working"],
        ["fv-researcher", "How rain falls", "back"],
      ],
    );
    assert.equal(work.told?.text, "Two helpers are looking.");
    const frames = [9, 8, 7, 6].map((i) => `tried/frames/f-${i}.png`);
    assert.deepEqual(
      work.files.map((f) => f.path),
      ["research/rain.mp4", ...frames],
    );
    // The next step begins with nobody at work.
    await r.through("explore");
    assert.deepEqual(((await r.app("films/lio")).body.work as RoomWork).helpers, []);
  } finally {
    await r.close();
  }
});

test("a helper of OpenCode is called by its own names, and a message to it is no new one", async () => {
  const r = await rig();
  try {
    await r.begin();
    await r.through("intent");
    await r.host.opened("fv-explore");
    const main = { session: "s1", who: "main" as const, cwd: r.folder };
    const prompt = "Video: lio\nLook for songs.";
    const scout = { agent: "fv-scout", description: "Songs of rain", prompt };
    assert.match(
      await r.host.may("subagent", { ...scout, agent: "fv-viewer" }),
      /fv-viewer has no work in Explore/,
    );
    assert.equal(await r.host.may("subagent", scout, { call: "t1" }), "");
    await r.client.host({ ...main, kind: "called", call: "t1", started: "ses_1", ended: false });
    await r.client.host({ ...main, kind: "ended", who: "helper", helper: "ses_1" });
    const again = { ...scout, sessionID: "ses_1", description: "Slower ones" };
    assert.equal(await r.host.may("subagent", again, { call: "t2" }), "");
    const { helpers } = (await r.app("films/lio")).body.work as RoomWork;
    assert.deepEqual(
      helpers.map(({ agent, task, state }) => [agent, task, state]),
      [["fv-scout", "Slower ones", "working"]],
    );
    assert.match(await r.host.may("automation_create", {}), /stays closed while a film is open/);
  } finally {
    await r.close();
  }
});

test("a helper that tells no end is not at work for ever, and one written to goes on", () => {
  const base = { session: "s1", agent: "fv-scout", task: "Songs", step: "explore" as const };
  const called = (at: string, helper?: string): { row: HostRow } => ({
    row: { ...base, what: "called", call: `c${at}`, at, ...(helper ? { helper } : {}) },
  });
  const t = (minute: number) => new Date(minute * 60_000).toISOString();
  const [first] = helpersIn([called(t(0))]);
  assert.ok(first);
  assert.equal(stateOf(first, undefined, 29 * 60_000).state, "working");
  assert.equal(stateOf(first, undefined, 31 * 60_000).state, "silent");
  assert.equal(stateOf(first, 20 * 60_000, 31 * 60_000).state, "working");

  const rows = [
    called(t(0)),
    { row: { session: "s1", what: "runs", call: `c${t(0)}`, helper: "h1" } as const },
    { row: { session: "s1", what: "ended", helper: "h1", at: t(5) } as const },
    called(t(6), "h1"),
  ];
  const [again, ...others] = helpersIn(rows);
  assert.equal(others.length, 0);
  assert.equal(again?.since, t(6));
  assert.equal(again?.until, undefined);
});
