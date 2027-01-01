/** What the user wrote about a step on screen makes a round: who has it, its time, and its end. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import type { RoomFilmResponse } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { openJournal } from "../../src/journal/index.ts";
import { type Clock, once, stillClock } from "../helpers/clock.ts";
import { test } from "../helpers/spawning.ts";
import { rig } from "./rig.ts";

const GRACE_MS = 300;
type Rig = Awaited<ReturnType<typeof rig>>;

/** A film with Intent on screen and a Director who rests, and what the app reads of it. */
const onScreen = async (
  work: (r: Rig, film: ReturnType<typeof readerOf>, clock: Clock) => Promise<void>,
) => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  try {
    await r.begin();
    await r.show("intent");
    await rests(r);
    await work(r, readerOf(r), clock);
  } finally {
    clock.stop();
    await r.close();
  }
};
const main = (r: Rig) => ({
  session: "s1",
  who: "main" as const,
  cwd: r.folder,
  reads: true as const,
});
const works = (r: Rig) => r.client.host({ ...main(r), kind: "used" });
const rests = (r: Rig) =>
  r.client.host({ ...main(r), kind: "rested", text: "I wait.", running: [] });
const readerOf = (r: Rig) => async () => {
  const { who, clock } = (await r.app("films/lio")).body as unknown as RoomFilmResponse;
  const { at: _, used = 0, ...rest } = clock ?? {};
  return { state: who?.state, used, ...rest };
};
const send = async (r: Rig, text: string) => {
  const { body } = await r.app("messages", {
    film: "lio",
    id: `m-${text.length}`,
    notes: [{ text }],
  });
  return (body.notes as { id: string }[])[0]?.id ?? "";
};
const linesOf = async (r: Rig) =>
  ((await r.client.next({ film: r.dir })) as { lines: string[] }).lines.join("\n");

test("sent, worked on and shown again: the team has it until then, and its time counts", () =>
  onScreen(async (r, film, clock) => {
    assert.equal((await film()).state, "yours");
    const note = await send(r, "Rounder letters");
    const next = await linesOf(r);
    assert.match(
      next,
      /A comment of the user waits for you: .* show Intent again with framevise show/,
    );
    assert.match(next, /The user can say yes all the same/);
    await works(r);
    await r.client.stepAnswer({ film: r.dir, note, words: "They get rounder now.", now: true });
    await clock.pass(1_200);
    const now = await film();
    assert.deepEqual(
      [now.state, now.comments, now.running, now.limit],
      ["working", true, true, undefined],
    );
    assert.ok(now.used >= 1);
    assert.match(await linesOf(r), /This round of changes has no limit of its own/);

    await r.show("intent", { came: [{ note, done: true, what: "Rounder letters" }] });
    await rests(r);
    const after = await film();
    assert.deepEqual(
      [after.state, after.comments, after.running, after.limit],
      ["yours", undefined, false, 600],
    );
    assert.equal(after.all?.rounds, 2);
    assert.ok((after.all?.used ?? 0) >= after.used + 1);
  }));

test("a question answered in words is with the team until the Director waits again", () =>
  onScreen(async (r, film, clock) => {
    const note = await send(r, "Is it day or night?");
    await works(r);
    await clock.pass(50);
    await r.client.stepAnswer({ film: r.dir, note, words: "It is night." });
    assert.equal((await film()).state, "working", "his turn goes on");
    const waits = r.client.stepWait({ film: r.dir, maxMs: 1_500 });
    await once(film, ({ state }) => state === "yours", "the wait holds");
    await clock.pass(200);
    const now = await film();
    assert.deepEqual(
      [now.state, now.comments, now.running, now.limit],
      ["yours", undefined, false, 600],
    );
    await works(r);
    assert.equal((await film()).state, "yours", "what else he does is no work on it");
    await clock.until(waits);
  }));

test("his yes is taken while the team works on his comment, and ends the round", () =>
  onScreen(async (r, film, clock) => {
    const note = await send(r, "Rounder letters");
    await works(r);
    await r.client.stepAnswer({ film: r.dir, note, words: "They get rounder now.", now: true });
    await clock.pass(50);
    assert.equal((await film()).state, "working");
    const { status } = await r.decide("intent", { verdict: "approve", pick: "a" });
    assert.equal(status, 200);
    const now = await film();
    assert.deepEqual(
      [now.comments, now.all, now.limit, now.running],
      [undefined, undefined, 900, true],
    );
    assert.match(await linesOf(r), /Step: Explore\./);
  }));

test("a restart in the middle of a round keeps its time, and it goes on", async () => {
  const clock = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  try {
    await r.begin();
    await r.show("intent");
    const note = await send(r, "Rounder letters");
    await works(r);
    await r.client.stepAnswer({ film: r.dir, note, words: "They get rounder now.", now: true });
    await clock.pass(1_200);
    await r.engine.stop();
    const again = await serve({ home: r.home, log: () => {}, pictureOf: async () => undefined });
    try {
      const token = readFileSync(enginePaths(r.home).token, "utf8");
      const url = `http://127.0.0.1:${again.pagePort}/room/v0/films/lio?token=${token}`;
      const read = async () => (await (await fetch(url)).json()) as RoomFilmResponse;
      const before = (await read()).clock;
      assert.equal(before?.comments, true);
      assert.ok((before?.used ?? 0) >= 1, "the time before counts");
      await works(r);
      await clock.pass(1_200);
      const later = await read();
      assert.deepEqual([later.who?.state, later.clock?.running], ["working", true]);
      assert.ok((later.clock?.used ?? 0) > (before?.used ?? 0));
    } finally {
      await again.stop();
    }
  } finally {
    clock.stop();
    await r.close();
  }
});

test("a computer that was switched off in a round counts until the team last saved a file", async () => {
  const time = stillClock();
  const r = await rig("lio", { graceMs: GRACE_MS });
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  try {
    await r.begin();
    await r.show("intent");
    await send(r, "Rounder letters");
    await r.engine.stop();
    const journal = openJournal(enginePaths(r.home).journal);
    journal.appendHost("lio", { session: "", what: "works", at: ago(60).toISOString() });
    journal.close();
    for (const { parentPath, name } of readdirSync(r.dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      utimesSync(join(parentPath, name), ago(50), ago(50));
    }
    const again = await serve({ home: r.home, log: () => {}, pictureOf: async () => undefined });
    try {
      const token = readFileSync(enginePaths(r.home).token, "utf8");
      const url = `http://127.0.0.1:${again.pagePort}/room/v0/films/lio?token=${token}`;
      await fetch(url);
      await time.pass(100);
      const { clock } = (await (await fetch(url)).json()) as RoomFilmResponse;
      assert.equal(clock?.running, false);
      // A file's time may lose a part of its last millisecond.
      assert.equal(Math.round((clock?.used ?? 0) / 10), 60, `${clock?.used} seconds`);
    } finally {
      await again.stop();
    }
  } finally {
    time.stop();
    await r.close();
  }
});
