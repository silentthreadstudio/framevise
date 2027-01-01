/** A film's files over the room's route: types, byte ranges, confinement and big files. */
import assert from "node:assert/strict";
import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  renameSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { test } from "../../helpers/spawning.ts";
import { LISTENS, open, openOn, pause, type Room, until, withRoom } from "./helpers.ts";

const BYTES = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251));
const media = (path: string) => `/room/v0/media/toy/${path}`;

function put({ film }: Room, path: string, data: Buffer | string = BYTES) {
  mkdirSync(join(film, path, ".."), { recursive: true });
  writeFileSync(join(film, path), data);
}

for (const { name, listen } of LISTENS) {
  // Bun.serve sends a streamed body chunked and drops its length; Content-Range still gives it.
  const assertLength = (given: string | undefined, length: number, what: string) =>
    assert.equal(given, name === "node" ? String(length) : undefined, what);

  describe(`room media on ${name}`, () => {
    test("serves each type by name, and a film's HTML and scripts as bytes only", () =>
      withRoom(listen, async (room) => {
        for (const [file, type] of [
          ["a.wav", "audio/wav"],
          ["a.mp3", "audio/mpeg"],
          ["a.M4A", "audio/mp4"],
          ["beats/b1/renders/a b.mp4", "video/mp4"],
          ["page.html", "application/octet-stream"],
          ["code.js", "application/octet-stream"],
        ] as const) {
          put(room, file);
          const reply = await room.ask({ path: media(encodeURI(file)) });
          assert.equal(reply.status, 200, file);
          assert.equal(reply.headers["content-type"], type, file);
          assertLength(reply.headers["content-length"], BYTES.length, file);
          assert.equal(reply.headers["accept-ranges"], "bytes", file);
          assert.equal(reply.headers["x-content-type-options"], "nosniff", file);
          assert.ok(reply.body.equals(BYTES), file);
        }
      }));

    test("answers a range with 206 and exactly those bytes", () =>
      withRoom(listen, async (room) => {
        put(room, "a.mp4");
        const size = BYTES.length;
        for (const [header, from, to] of [
          ["bytes=0-0", 0, 1],
          ["bytes=10-70009", 10, 70_010],
          ["bytes=199990-", 199_990, size],
          ["bytes=-7", size - 7, size],
          ["bytes=100-999999999", 100, size],
        ] as const) {
          const reply = await room.ask({ path: media("a.mp4"), headers: { range: header } });
          assert.equal(reply.status, 206, header);
          assert.equal(reply.headers["content-range"], `bytes ${from}-${to - 1}/${size}`, header);
          assertLength(reply.headers["content-length"], to - from, header);
          assert.ok(reply.body.equals(BYTES.subarray(from, to)), header);
        }
        const past = await room.ask({
          path: media("a.mp4"),
          headers: { range: `bytes=${size}-` },
        });
        assert.equal(past.status, 416);
        assert.equal(past.headers["content-range"], `bytes */${size}`);
        for (const range of ["bytes=5-1", "bytes=0-1,4-5", "items=0-1"]) {
          const reply = await room.ask({ path: media("a.mp4"), headers: { range } });
          assert.equal(reply.status, 200, range);
          assert.equal(reply.body.length, size, range);
        }
        await until(() => openOn(join(room.film, "a.mp4")) === 0, "every file closed");
      }));

    test("refuses a path that leaves the film, however it is spelled", () =>
      withRoom(listen, async (room) => {
        const outside = join(room.root, "secret.txt");
        writeFileSync(outside, "outside");
        mkdirSync(join(room.root, "other"));
        writeFileSync(join(room.root, "other", "secret.txt"), "outside");
        put(room, "kept/a.txt", "inside");
        symlinkSync(outside, join(room.film, "link.txt"));
        symlinkSync(join(room.root, "other"), join(room.film, "folder"));
        linkSync(outside, join(room.film, "hard.txt"));
        symlinkSync(join(room.film, "kept", "a.txt"), join(room.film, "near.txt"));
        for (const path of [
          "../../secret.txt",
          "%2e%2e/%2e%2e/secret.txt",
          "..%2F..%2Fsecret.txt",
          "kept/..%2F..%2F..%2Fsecret.txt",
          encodeURIComponent(outside),
          "%00",
          "%zz",
          "kept",
          "",
          "link.txt",
          "folder/secret.txt",
          "hard.txt",
        ]) {
          const reply = await room.ask({ path: media(path) });
          assert.equal(reply.status, 404, path);
          assert.equal(reply.text.includes("outside"), false, path);
        }
        assert.equal((await room.ask({ path: media("near.txt") })).text, "inside");
        assert.equal((await room.ask({ path: "/room/v0/media/none/a.txt" })).status, 404);
      }));

    test("serves nothing of a film folder that has become a link", () =>
      withRoom(listen, async (room) => {
        put(room, "a.txt", "inside");
        assert.equal((await room.ask({ path: media("a.txt") })).status, 200);
        const moved = join(room.root, "moved");
        renameSync(room.film, moved);
        symlinkSync(moved, room.film);
        assert.equal((await room.ask({ path: media("a.txt") })).status, 404);
      }));

    test("serves a range of a 5 GB sparse file and reads only as fast as its client", () =>
      withRoom(listen, async (room) => {
        const file = join(room.film, "big.mp4");
        const size = 5 * 2 ** 30;
        writeFileSync(file, "");
        truncateSync(file, size);
        const fd = openSync(file, "r+");
        writeSync(fd, "the end", size - 7);
        closeSync(fd);

        const before = process.memoryUsage().rss;
        const tail = await room.ask({ path: media("big.mp4"), headers: { range: "bytes=-7" } });
        assert.equal(tail.status, 206);
        assert.equal(tail.text, "the end");

        // A client that asks for the whole file and stops reading, then leaves mid-file.
        const { socket, head } = await open(room.port, room.url(media("big.mp4")));
        assert.match(head, /^HTTP\/1\.1 200/);
        // Time to read on, if it did: a slow machine reads less in it and can only make this pass.
        await pause(1_000);
        const grown = (process.memoryUsage().rss - before) / 2 ** 20;
        assert.ok(grown < 200, `memory grew ${grown.toFixed(0)} MB`);
        assert.equal(openOn(file), 1);
        socket.destroy();
        await until(() => openOn(file) === 0, "the file closed once the client left");
      }));
  });
}
