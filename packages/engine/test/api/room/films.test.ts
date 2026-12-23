/** What the room's films list says for the window's bar: each film's title and its approvals. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { type RoomFilmSummary, RoomFilmsResponse } from "@framevise/spec";
import { writeRegistry } from "../../../src/client/index.ts";
import { importedDefinition } from "../../../src/film/index.ts";
import { test } from "../../helpers/spawning.ts";
import { LISTENS, type Room, withRoom } from "./helpers.ts";

const summary = async (room: Room): Promise<RoomFilmSummary> => {
  const reply = await room.ask({ path: "/room/v0/films" });
  assert.equal(reply.status, 200, reply.text);
  const [film] = RoomFilmsResponse.parse(reply.json()).films;
  assert.ok(film);
  return film;
};

const filmJson = (room: Room, value: unknown) =>
  writeFileSync(join(room.film, "film.json"), JSON.stringify(value));

async function submitAndOpen({ client, film }: Room, stage: string) {
  await client.submit({ film, step: stage });
  await client.gateOpen({ film, stage });
}

const decide = (room: Room, gate: string, verdict: string) =>
  room.ask({ method: "POST", path: `/room/v0/gates/toy.${gate}/decide`, body: { verdict } });

for (const { name, listen } of LISTENS) {
  describe(`room films on ${name}`, () => {
    test("says the film's title, and its slug where film.json gives none", () =>
      withRoom(listen, async (room) => {
        assert.equal((await summary(room)).title, "toy");
        filmJson(room, { id: "toy", title: "  The tide clock " });
        assert.equal((await summary(room)).title, "The tide clock");
        for (const title of ["   ", 7, null]) {
          filmJson(room, { id: "toy", title });
          assert.equal((await summary(room)).title, "toy", JSON.stringify(title));
        }
        writeFileSync(join(room.film, "film.json"), "{ half");
        assert.equal((await summary(room)).title, "toy");
        filmJson(room, { id: "toy", title: `a\u202eb\n${"c".repeat(400)}` });
        const long = (await summary(room)).title;
        assert.equal(long.length, 200);
        assert.ok(long.startsWith("a?b?c"), long.slice(0, 10));
      }));

    test("counts approvals from the gates of the film's own steps", () =>
      withRoom(listen, async (room) => {
        const steps = (research: boolean, concept: boolean) => [
          { id: "research", approved: research },
          { id: "concept", approved: concept },
        ];
        assert.deepEqual((await summary(room)).approvals, {
          done: 0,
          of: 2,
          now: "research",
          steps: steps(false, false),
        });
        await submitAndOpen(room, "research");
        assert.equal((await summary(room)).approvals.now, "research");
        await decide(room, "research", "approve");
        assert.deepEqual((await summary(room)).approvals, {
          done: 1,
          of: 2,
          now: "concept",
          steps: steps(true, false),
        });
        await submitAndOpen(room, "concept");
        await decide(room, "concept", "changes");
        assert.equal((await summary(room)).approvals.done, 1);
        await submitAndOpen(room, "concept");
        await decide(room, "concept", "approve");
        assert.deepEqual((await summary(room)).approvals, {
          done: 2,
          of: 2,
          now: null,
          steps: steps(true, true),
        });
      }));

    test("an imported film with other gates shows its own number", () =>
      withRoom(listen, async (room) => {
        writeRegistry([{ dir: room.film, definition: importedDefinition() }], room.home);
        const { approvals } = await summary(room);
        assert.deepEqual(
          approvals.steps.map((s) => s.id),
          [
            "research",
            "concept",
            "look",
            "styleframes",
            "voice",
            "beat",
            "film",
            "package",
            "publish",
          ],
        );
        assert.deepEqual([approvals.done, approvals.of, approvals.now], [0, 9, "research"]);
      }));
  });
}
