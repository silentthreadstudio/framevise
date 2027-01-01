/** The room's routes against a real engine: films, a decision, notes and the event stream. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { get, type IncomingMessage } from "node:http";
import { join } from "node:path";
import { describe } from "node:test";
import {
  GateDecideResponse,
  Note,
  ROOM_ORIGIN,
  ROOM_TEXT_MAX,
  RoomEvent,
  RoomFilmResponse,
  RoomFilmsResponse,
} from "@framevise/spec";
import { startMs, test } from "../../helpers/spawning.ts";
import { LISTENS, pause, type Room, until, useFilm, withRoom } from "./helpers.ts";

const OPTIONS = [
  { id: "a", line: "the first" },
  { id: "b", line: "the second" },
];

async function openGate({ client, film }: Room) {
  await client.submit({ film, step: "research", options: OPTIONS });
  await client.gateOpen({ film, stage: "research" });
}

const post = (room: Room, path: string, body: unknown) => room.ask({ method: "POST", path, body });

/** The room's event stream, its events parsed as they arrive. */
async function listenTo(room: Room) {
  const events: RoomEvent[] = [];
  let ended = false;
  let text = "";
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const headers = { origin: ROOM_ORIGIN };
    const path = room.url("/room/v0/events");
    get({ host: "127.0.0.1", port: room.port, path, headers }, resolve).on("error", reject);
  });
  res.setEncoding("utf8");
  res.on("data", (chunk: string) => {
    text += chunk;
    const blocks = text.split("\n\n");
    text = blocks.pop() ?? "";
    for (const block of blocks) {
      if (block.startsWith("data: ")) events.push(RoomEvent.parse(JSON.parse(block.slice(6))));
    }
  });
  res.on("error", () => {});
  res.on("close", () => {
    ended = true;
  });
  return { res, events, ended: () => ended };
}

for (const { name, listen } of LISTENS) {
  describe(`room routes on ${name}`, () => {
    test("lists the films and shows one with its gates and options", () =>
      withRoom(listen, async (room) => {
        await openGate(room);
        const list = await room.ask({ path: "/room/v0/films" });
        assert.equal(list.status, 200);
        assert.deepEqual(RoomFilmsResponse.parse(list.json()).films, [
          {
            film: "toy",
            title: "toy",
            mode: "film",
            stage: "research",
            gate: { gate_id: "toy.research", stage: "research", status: "pending" },
            job: null,
            approvals: {
              done: 0,
              of: 2,
              now: "research",
              steps: [
                { id: "research", approved: false },
                { id: "concept", approved: false },
              ],
            },
          },
        ]);
        const one = RoomFilmResponse.parse((await room.ask({ path: "/room/v0/films/toy" })).json());
        assert.equal(one.stage, "research");
        assert.deepEqual(one.gates[0]?.options, OPTIONS);
        assert.deepEqual([one.decisions, one.notes, one.jobs], [[], [], []]);
      }));

    test("gives a gate the files its stage expects, and a decided one its own options", () =>
      withRoom(listen, async (room) => {
        await openGate(room);
        const gate = async () =>
          RoomFilmResponse.parse((await room.ask({ path: "/room/v0/films/toy" })).json()).gates[0];
        const open = await gate();
        assert.deepEqual(open?.submission, {
          files: [{ path: "research/subject.md", kind: "document", bytes: 11 }],
          truncated: false,
        });
        // Today's disk, not the submit's.
        writeFileSync(join(room.film, "research/subject.md"), "rewritten since");
        assert.equal((await gate())?.submission?.files[0]?.bytes, 15);

        await post(room, "/room/v0/gates/toy.research/decide", { verdict: "changes" });
        const again = [{ id: "c", line: "the third" }];
        await room.client.submit({ film: room.film, step: "research", options: again });
        assert.deepEqual((await gate())?.options, OPTIONS);
      }));

    test("a long note or decision note is refused with the cap", () =>
      withRoom(listen, async (room) => {
        await openGate(room);
        const long = "a".repeat(ROOM_TEXT_MAX + 1);
        for (const reply of [
          await post(room, "/room/v0/notes", { film: "toy", text: long }),
          await post(room, "/room/v0/gates/toy.research/decide", {
            verdict: "approve",
            note: long,
          }),
        ]) {
          assert.equal(reply.status, 422);
          assert.match(reply.text, /at most 8000 characters/);
        }
        // The longest text allowed fits a body however JSON escapes it.
        const worst = "a".concat("\u0001".repeat(ROOM_TEXT_MAX - 1));
        const reply = await post(room, "/room/v0/notes", { film: "toy", text: worst });
        assert.equal(reply.status, 200, reply.text);
      }));

    test("a body past 64 KB is answered 413 with the room's CORS header", () =>
      withRoom(listen, async (room) => {
        await openGate(room);
        const note = JSON.stringify({ film: "toy", text: "a".repeat(128 * 1024) });
        for (const path of ["/room/v0/notes", "/room/v0/gates/toy.research/decide"]) {
          const reply = await post(room, path, note);
          assert.equal(reply.status, 413, path);
          assert.equal(reply.headers["access-control-allow-origin"], ROOM_ORIGIN, path);
          assert.match(reply.text, /larger than 65536 bytes/);
        }
        const chunked = await room.ask({
          method: "POST",
          path: "/room/v0/notes",
          headers: { "transfer-encoding": "chunked" },
          body: note,
        });
        assert.equal(chunked.status, 413);
        assert.equal(chunked.headers["access-control-allow-origin"], ROOM_ORIGIN);
        assert.deepEqual((await room.client.status({ film: room.film })).notes, []);
      }));

    test("a decision with its pick wakes a CLI gate wait", () =>
      withRoom(listen, async (room) => {
        await openGate(room);
        const waiting = room.client.gateWait({ gate_id: "toy.research", maxMs: startMs() });
        // Time for the wait to hold first. One that came later would be given the decision as well.
        await pause(100);
        const body = { verdict: "approve", note: "go", pick: "b" };
        const decided = await post(room, "/room/v0/gates/toy.research/decide", body);
        assert.equal(decided.status, 200, decided.text);
        assert.equal(GateDecideResponse.parse(decided.json()).decision.pick, "b");
        const woke = await waiting;
        assert.equal(woke.status, "decided");
        assert.equal(woke.status === "decided" && woke.decision.note, "go");
        const one = RoomFilmResponse.parse((await room.ask({ path: "/room/v0/films/toy" })).json());
        assert.equal(one.decisions[0]?.decision.pick, "b");
        assert.equal(one.stage, "concept");

        const again = await post(room, "/room/v0/gates/toy.research/decide", body);
        assert.equal(again.status, 409);
        assert.equal((await post(room, "/room/v0/gates/toy.none/decide", body)).status, 404);
        assert.equal((await post(room, "/room/v0/gates/none.x/decide", body)).status, 404);
      }));

    test("pins a note, giving it an id and a kind", () =>
      withRoom(listen, async (room) => {
        useFilm(room.film, "windowed-film");
        const region = { x: 1, y: 2, w: 3, h: 4 };
        const cases = [
          { where: { range: [1, 23] }, kind: "range" },
          { where: { time: 22.9, format: "9x16" }, kind: "frame" },
          { where: { region, format: "1x1" }, kind: "frame" },
          { where: {}, kind: "text" },
        ];
        const ids = new Set<string>();
        for (const { where, kind } of cases) {
          const reply = await post(room, "/room/v0/notes", { film: "toy", text: "n", ...where });
          assert.equal(reply.status, 200, reply.text);
          const note = Note.parse(reply.json());
          assert.match(note.id, /^n-[0-9a-f]{8}$/);
          assert.deepEqual([note.kind, note.state, note.where], [kind, "open", where]);
          ids.add(note.id);
        }
        const { notes } = await room.client.status({ film: room.film });
        assert.deepEqual(new Set(notes.map((n) => n.id)), ids);
      }));

    for (const fixture of ["windowed-film", "beat-film"] as const) {
      const end = fixture === "windowed-film" ? 23 : 14.5;
      test(`refuses a note outside a ${fixture} or in a format it lacks`, () =>
        withRoom(listen, async (room) => {
          useFilm(room.film, fixture);
          const pin = (where: object) =>
            post(room, "/room/v0/notes", { film: "toy", text: "n", ...where });
          assert.equal((await pin({ time: end - 0.1, range: [0, end] })).status, 200);
          const lacked = fixture === "beat-film" ? "1x1" : "4x5";
          for (const where of [
            { time: end },
            { time: -1 },
            { range: [0, end + 0.1] },
            { range: [2, 1] },
            { format: lacked },
            { text: " " },
            { id: "mine" },
            { region: { x: 0, y: 0, w: 1, h: 1 } },
            { format: "9x16", region: { x: 99_999, y: 0, w: 1, h: 1 } },
            { format: "9x16", region: { x: 1, y: 0, w: 1080, h: 1 } },
            { format: "9x16", region: { x: 0, y: 1, w: 1, h: 1920 } },
          ]) {
            const reply = await pin(where);
            assert.equal(reply.status, 422, `${JSON.stringify(where)} ${reply.text}`);
          }
          const whole = { x: 0, y: 0, w: 1080, h: 1920 };
          assert.equal((await pin({ format: "9x16", region: whole })).status, 200);
          assert.equal((await room.client.status({ film: room.film })).notes.length, 2);
        }));
    }

    test("streams gate and note events as the journal changes, until the engine stops", () =>
      withRoom(listen, async (room) => {
        const { res, events, ended } = await listenTo(room);
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers["content-type"], "text/event-stream");
        assert.equal(res.headers["access-control-allow-origin"], ROOM_ORIGIN);
        await openGate(room);
        await until(() => events.length === 1, "the gate opening");
        await post(room, "/room/v0/notes", { film: "toy", text: "hello" });
        await room.client.gateDecide({ gate_id: "toy.research", verdict: "changes" });
        await until(() => events.length === 3, "the note and the decision");
        assert.deepEqual(
          events.map((e) => [e.type, e.film]),
          [
            ["gate", "toy"],
            ["note", "toy"],
            ["gate", "toy"],
          ],
        );
        const seqs = events.map((e) => e.seq);
        assert.deepEqual(
          seqs,
          [...seqs].sort((a, b) => a - b),
        );
        await room.stop();
        await until(ended, "the stream ending");
      }));

    test("a note on a film whose film.json is broken needs no time, range or format", () =>
      withRoom(listen, async (room) => {
        writeFileSync(join(room.film, "film.json"), JSON.stringify({ id: "toy" }));
        const pin = { film: "toy", text: "n" };
        assert.equal((await post(room, "/room/v0/notes", pin)).status, 200);
        const timed = await post(room, "/room/v0/notes", { ...pin, time: 0 });
        assert.equal(timed.status, 422);
      }));
  });
}
