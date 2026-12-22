/** The room with a film whose `film.json` cannot be read: it says so, and nothing else waits. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { RoomFilmResponse, RoomFilmsResponse, UNOPENED_MAX } from "@framevise/spec";
import { writeRegistry } from "../../../src/client/index.ts";
import { toy } from "../../process/toy.ts";
import { LISTENS, withRoom } from "./helpers.ts";
import { makePipe, neverWaits } from "./pipe.ts";

const boardStage = {
  id: "styleframes",
  gate: "styleframes",
  agent: "a",
  skill: "s",
  refs: [],
  expects: ["styleframes/still.png"],
  allowedJobs: [],
};

for (const { name, listen } of LISTENS) {
  describe(`a hostile film on ${name}`, () => {
    test("is listed as unopened, and the other films are listed", () =>
      withRoom(listen, async (room) => {
        const bad = join(room.root, "films", "piped");
        mkdirSync(bad);
        makePipe(join(bad, "film.json"));
        const definition = toy();
        writeRegistry(
          [
            { dir: bad, definition },
            { dir: join(room.root, "films", "gone"), definition },
            { dir: room.film, definition },
          ],
          room.home,
        );
        const reply = await neverWaits(join(bad, "film.json"), async () => {
          const started = performance.now();
          const [list, status] = await Promise.all([
            room.ask({ path: "/room/v0/films" }),
            room.client.status({ film: room.film }),
          ]);
          assert.ok(performance.now() - started < 1_000);
          assert.equal(status.film, "toy");
          return list;
        });
        const list = RoomFilmsResponse.parse(reply.json());
        assert.deepEqual(
          list.films.map((f) => f.film),
          ["toy"],
        );
        assert.deepEqual(list.unopened, [
          { name: "gone", why: "the folder is gone or is no folder; put it back where it was" },
          {
            name: "piped",
            why: "film.json is not a file but a named pipe; replace it with an ordinary file",
          },
        ]);
        assert.ok(!reply.text.includes(room.root), "no path reaches the room");
      }));

    test("cleans and cuts what it says of a film, and logs it once", () =>
      withRoom(listen, async (room) => {
        const bad = join(room.root, "films", "esc\u001b[31m\nred\u202Egpj");
        const long = join(room.root, "films", "long");
        for (const dir of [bad, long]) mkdirSync(dir);
        writeFileSync(join(bad, "film.json"), "{");
        writeFileSync(join(long, "film.json"), JSON.stringify({ id: "a".repeat(1_000_000) }));
        const definition = toy();
        writeRegistry(
          [
            { dir: bad, definition },
            { dir: long, definition },
          ],
          room.home,
        );
        let reply = await room.ask({ path: "/room/v0/films" });
        reply = await room.ask({ path: "/room/v0/films" });
        const { unopened = [] } = RoomFilmsResponse.parse(reply.json());
        assert.equal(unopened[0]?.name, "esc?[31m?red?gpj");
        assert.match(unopened[1]?.why ?? "", /id is too long/);
        assert.ok(reply.text.length < 1_000, `${reply.text.length} bytes`);
        const left = room.logs.filter((m) => m.startsWith("the room left out"));
        assert.equal(left.length, 2);
        for (const line of room.logs) {
          assert.doesNotMatch(line, /[\p{Cc}\p{Bidi_Control}]/u);
          assert.ok(line.length <= 300, `${line.length}`);
        }
      }));

    test("lists an id held twice, and no more unopened films than the cap", () =>
      withRoom(listen, async (room) => {
        const twin = join(room.root, "films", "twin");
        mkdirSync(twin);
        writeFileSync(join(twin, "film.json"), JSON.stringify({ id: "toy" }));
        const definition = toy();
        const gone = Array.from({ length: UNOPENED_MAX }, (_, i) => ({
          dir: join(room.root, "films", `z${String(i).padStart(3, "0")}`),
          definition,
        }));
        writeRegistry(
          [...gone.toReversed(), { dir: room.film, definition }, { dir: twin, definition }],
          room.home,
        );
        const reply = await room.ask({ path: "/room/v0/films" });
        const { unopened = [] } = RoomFilmsResponse.parse(reply.json());
        assert.equal(unopened.length, UNOPENED_MAX);
        assert.equal(unopened[0]?.name, "twin");
        assert.match(
          unopened[0]?.why ?? "",
          /toy is registered twice, by the folders toy and twin/,
        );
        assert.equal(unopened[1]?.name, "z000");
        assert.equal(unopened.at(-1)?.name, "z098");
        assert.ok(!reply.text.includes(room.root), "no path reaches the room");
      }));

    test("answers for a film whose plan is a named pipe, and other requests go on", () =>
      withRoom(listen, async (room) => {
        const styleframes = { ...(toy() as object), stages: [boardStage] };
        writeRegistry([{ dir: room.film, definition: styleframes }], room.home);
        mkdirSync(join(room.film, "styleframes"));
        writeFileSync(join(room.film, "styleframes/still.png"), "x");
        await room.client.submit({ film: room.film, step: "styleframes" });
        await room.client.gateOpen({ film: room.film, stage: "styleframes" });
        const path = join(room.film, "styleframes/plan.json");
        makePipe(path);
        const reply = await neverWaits(path, async () => {
          const started = performance.now();
          const [film] = await Promise.all([
            room.ask({ path: "/room/v0/films/toy" }),
            room.client.status({ film: room.film }),
          ]);
          assert.ok(performance.now() - started < 1_000);
          return film;
        });
        const [gate] = RoomFilmResponse.parse(reply.json()).gates;
        assert.match(
          gate?.submission?.planError ?? "",
          /plan\.json is not a file but a named pipe/,
        );
      }));
  });
}
