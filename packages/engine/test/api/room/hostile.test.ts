/** The room with a film whose `film.json` cannot be read: it says so, and nothing else waits. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { RoomFilmResponse, RoomFilmsResponse, UNOPENED_MAX } from "@framevise/spec";
import { writeRegistry } from "../../../src/client/index.ts";
import { cpuTimer } from "../../helpers/busy.ts";
import { test } from "../../helpers/spawning.ts";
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
          const used = cpuTimer();
          const [list, status] = await Promise.all([
            room.ask({ path: "/room/v0/films" }),
            room.client.status({ film: room.film }),
          ]);
          assert.ok(used() < 1_000, `${Math.round(used())} ms of CPU`);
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

    test("refuses the decision when a still changed while the page was reading", () =>
      withRoom(listen, async (room) => {
        const boards = join(room.film, "styleframes");
        mkdirSync(boards);
        const moments = Array.from({ length: 30 }, (_, i) => ({
          id: `m${String(i).padStart(3, "0")}`,
          beat: "b",
          t: 0,
          why: "w",
        }));
        writeFileSync(join(boards, "plan.json"), JSON.stringify({ moments }));
        const png = (width: number) => {
          const head = Buffer.alloc(24);
          head.write("IHDR", 12, "latin1");
          head.writeUInt32BE(width, 16);
          head.writeUInt32BE(9, 20);
          return head;
        };
        // The stills are listed as files, so the walk goes on long after it has passed the first.
        const expects = ["styleframes/plan.json", ...moments.map(({ id }) => `styleframes/${id}/`)];
        const stages = [{ ...boardStage, expects }];
        writeRegistry(
          [{ dir: room.film, definition: { ...(toy() as object), stages } }],
          room.home,
        );
        for (const { id } of moments) {
          mkdirSync(join(boards, id));
          for (const f of ["16x9", "9x16", "1x1"]) {
            writeFileSync(join(boards, id, `${f}.png`), png(16));
          }
        }
        await room.client.submit({ film: room.film, step: "styleframes" });
        await room.client.gateOpen({ film: room.film, stage: "styleframes" });
        const get = async () =>
          RoomFilmResponse.parse((await room.ask({ path: "/room/v0/films/toy" })).json());
        // The app's own steps: show the board, then read it again before deciding, and compare.
        const stamp = (film: RoomFilmResponse) => JSON.stringify(film.gates[0]?.submission);
        const still = join(boards, "m000/16x9.png");
        // The reads run on the test's clock, so a busy machine cuts none of them. The still changes,
        // and the decision's read is asked for, by an event of the page's read: its hundredth look
        // at that clock, when the walk is past the first still and far from done.
        const real = performance.now;
        let looks = 0;
        let paging = false;
        let decision: ReturnType<typeof get> | undefined;
        performance.now = () => {
          // The runtime reads the same clock for its own ends.
          if (!new Error().stack?.includes("submission.ts")) return real.call(performance);
          if (!paging) return 0;
          if (++looks === 100) {
            writeFileSync(still, Buffer.concat([png(16), Buffer.alloc(100)]));
            decision = get();
          }
          // Never late, and jumping back and forth so the walk gives way all along.
          return (looks % 2) * 30;
        };
        try {
          const shown = stamp(await get());
          paging = true;
          assert.equal(stamp(await get()), shown, "the page's read had passed the still");
          assert.ok(decision, "the still changed while the page was reading");
          assert.notEqual(stamp(await decision), shown, "what changed is not approved");
        } finally {
          performance.now = real;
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

    test("answers for a film whose concept.json is as bad as 1 MiB gets, others going on", () =>
      withRoom(listen, async (room) => {
        const stages = [
          { ...boardStage, id: "concept", gate: "concept", expects: ["concept.json"] },
        ];
        writeRegistry(
          [{ dir: room.film, definition: { ...(toy() as object), stages } }],
          room.home,
        );
        const fields =
          "sentence feeling tension carrier grammar music technique medium bar limits drivenBy";
        const option = Object.fromEntries(fields.split(" ").map((f) => [f, "x"]));
        const critic = { by: "critic", failed: [] };
        writeFileSync(
          join(room.film, "concept.json"),
          JSON.stringify({ options: [{ ...option, id: "a", material: [], critic }] }),
        );
        const options = [{ id: "a", line: "x" }];
        await room.client.submit({ film: room.film, step: "concept", options });
        await room.client.gateOpen({ film: room.film, stage: "concept" });
        // Empty options, each with a fault in every field: what the schema takes longest over.
        const worst = `{"options":[${"{},".repeat(349_000)}{}]}`;
        writeFileSync(join(room.film, "concept.json"), worst);
        const used = cpuTimer();
        const [reply] = await Promise.all([
          room.ask({ path: "/room/v0/films/toy" }),
          room.client.status({ film: room.film }),
        ]);
        assert.ok(used() < 1_000, `${Math.round(used())} ms of CPU`);
        const [gate] = RoomFilmResponse.parse(reply.json()).gates;
        assert.equal(gate?.submission?.criticsUnreadable, true);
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
          const used = cpuTimer();
          const [film] = await Promise.all([
            room.ask({ path: "/room/v0/films/toy" }),
            room.client.status({ film: room.film }),
          ]);
          assert.ok(used() < 1_000, `${Math.round(used())} ms of CPU`);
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
