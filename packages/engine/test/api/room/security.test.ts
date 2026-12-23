/** Who the room routes answer: the token, the Host and the Origin guards on every route. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { ROOM_ORIGIN } from "@framevise/spec";
import { test } from "../../helpers/spawning.ts";
import { type Ask, LISTENS, type Room, withRoom } from "./helpers.ts";

const ROUTES: Ask[] = [
  { path: "/room/v0/films" },
  { path: "/room/v0/films/toy" },
  { path: "/room/v0/media/toy/a.wav" },
  { path: "/room/v0/events" },
  { method: "POST", path: "/room/v0/gates/toy.research/decide", body: { verdict: "approve" } },
  { method: "POST", path: "/room/v0/notes", body: { film: "toy", text: "no" } },
];

/** The toy film with its research gate open and one file to serve. */
async function prepare({ client, film }: Room) {
  writeFileSync(join(film, "a.wav"), "RIFF");
  await client.submit({ film, step: "research" });
  return (await client.gateOpen({ film, stage: "research" })).url;
}

for (const { name, listen } of LISTENS) {
  describe(`room guards on ${name}`, () => {
    test("refuses every route without the token, the right Host or the room's origin", () =>
      withRoom(listen, async (room) => {
        await prepare(room);
        const own = `http://127.0.0.1:${room.port}`;
        const bad: Partial<Ask>[] = [
          { token: null },
          { token: "wrong" },
          { token: `${room.token}x` },
          { headers: { host: "evil.example" } },
          { headers: { host: `127.0.0.1:${room.port + 1}` } },
          { origin: "null" },
          { origin: "https://evil.example" },
          { origin: own },
          { origin: "framevise-room://app.evil" },
          { origin: "framevise://app" },
          { origin: null, headers: { "sec-fetch-site": "cross-site" } },
          { origin: null, headers: { "sec-fetch-site": "same-site" } },
        ];
        for (const route of ROUTES) {
          for (const change of bad) {
            const reply = await room.ask({ ...route, ...change });
            const what = `${route.path} ${JSON.stringify(change)}`;
            assert.equal(reply.status, 403, what);
            assert.equal(reply.text.includes(room.token), false, what);
            assert.equal(reply.headers["referrer-policy"], "no-referrer", what);
            if (change.origin !== undefined) {
              assert.equal(reply.headers["access-control-allow-origin"], undefined, what);
            }
          }
        }
        const { gates, notes } = await room.client.status({ film: room.film });
        assert.equal(gates[0]?.status, "pending", "a refused decide decided nothing");
        assert.deepEqual(notes, [], "a refused note pinned nothing");
      }));

    test("refuses a Host that makes no URL, on the room routes and the gate page", () =>
      withRoom(listen, async (room) => {
        for (const path of ["/room/v0/films", "/gate/toy.research"]) {
          const reply = await room.ask({ path, headers: { host: "127.0.0.1:1.evil" } });
          // The Node transport answers it itself, before any handler.
          assert.equal(reply.status, name === "node" ? 400 : 403, path);
          assert.equal(reply.text.includes(room.token), false, path);
        }
      }));

    test("answers the room's origin with exactly that origin, never a wildcard", () =>
      withRoom(listen, async (room) => {
        await prepare(room);
        for (const path of ["/room/v0/films", "/room/v0/films/toy", "/room/v0/media/toy/a.wav"]) {
          const { status, headers } = await room.ask({ path });
          assert.equal(status, 200, path);
          assert.equal(headers["access-control-allow-origin"], ROOM_ORIGIN, path);
          assert.equal(headers.vary, "Origin", path);
          assert.equal(headers["referrer-policy"], "no-referrer", path);
          assert.equal(headers["cache-control"], "no-store", path);
        }
      }));

    test("a request with no Origin passes when no other site made it, with no CORS header", () =>
      withRoom(listen, async (room) => {
        for (const site of [undefined, "none", "same-origin"]) {
          const headers = site ? { "sec-fetch-site": site } : {};
          const reply = await room.ask({ path: "/room/v0/films", origin: null, headers });
          assert.equal(reply.status, 200, String(site));
          assert.equal(reply.headers["access-control-allow-origin"], undefined);
        }
      }));

    test("answers the room's preflight without the token, and no other", () =>
      withRoom(listen, async (room) => {
        const preflight = {
          method: "OPTIONS",
          path: "/room/v0/notes",
          token: null,
          headers: { "access-control-request-method": "POST" },
        };
        const reply = await room.ask(preflight);
        assert.equal(reply.status, 204);
        assert.equal(reply.headers["access-control-allow-origin"], ROOM_ORIGIN);
        assert.equal(reply.headers["access-control-allow-methods"], "GET, POST");
        assert.equal(reply.headers.vary, "Origin");
        for (const origin of [null, "null", "https://evil.example"]) {
          assert.equal((await room.ask({ ...preflight, origin })).status, 403, String(origin));
        }
        const rebound = { ...preflight.headers, host: "evil.example" };
        assert.equal((await room.ask({ ...preflight, headers: rebound })).status, 403);
        // An OPTIONS that is no preflight needs the token like any request.
        assert.equal((await room.ask({ ...preflight, headers: {} })).status, 403);
      }));

    test("the gate page refuses the room's origin, to read and to decide", () =>
      withRoom(listen, async (room) => {
        const url = new URL(await prepare(room));
        const page = `${url.pathname}${url.search}`;
        assert.equal((await room.ask({ path: page, token: null })).status, 403);
        const decide = await room.ask({
          method: "POST",
          path: `${url.pathname}/decide${url.search}`,
          token: null,
          body: "verdict=approve",
        });
        assert.equal(decide.status, 403);
        assert.equal((await room.ask({ path: page, token: null, origin: null })).status, 200);
        const { gates } = await room.client.status({ film: room.film });
        assert.equal(gates[0]?.status, "pending");
      }));

    test("keeps the token out of the log, the errors and the journal", () =>
      withRoom(listen, async (room) => {
        await prepare(room);
        const replies = [
          await room.ask({ path: "/room/v0/films/nothing" }),
          await room.ask({ path: "/room/v0/nothing" }),
          await room.ask({ path: "/room/v0/media/toy/nothing.wav" }),
          await room.ask({ method: "POST", path: "/room/v0/notes", body: "not json" }),
        ];
        assert.deepEqual(
          replies.map((r) => r.status),
          [404, 404, 404, 400],
        );
        writeFileSync(join(room.film, "film.json"), "broken");
        replies.push(
          await room.ask({
            method: "POST",
            path: "/room/v0/notes",
            body: { film: "toy", text: "t", time: 0 },
          }),
        );
        for (const reply of replies) assert.equal(reply.text.includes(room.token), false);
        assert.equal(room.logs.join("\n").includes(room.token), false);
        const status = await room.client.status({ film: room.film });
        assert.equal(JSON.stringify(status).includes(room.token), false);
      }));
  });
}
