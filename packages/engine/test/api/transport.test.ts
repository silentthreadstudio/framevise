/**
 * The transport port on each adapter this runtime loads: Bun loads `Bun.serve` and the Node twin,
 * Node only the twin. Each serves a Unix socket and a loopback TCP port, and holds a slow answer.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Listen } from "../../src/api/transport/index.ts";
import { send } from "../../src/client/http.ts";

const LISTENS: { name: string; listen: Listen }[] = [
  ...(process.versions.bun
    ? [{ name: "bun", listen: (await import("../../src/api/transport/bun.ts")).listen }]
    : []),
  { name: "node", listen: (await import("../../src/api/transport/node.ts")).listen },
];

const MAX = 1024;

/** Posts `size` bytes to the loopback `port`, declared or streamed in chunks; a reset is `-1`. */
function post(port: number, size: number, chunked: boolean, path = "/"): Promise<number> {
  return new Promise((resolve) => {
    const headers = chunked ? { "transfer-encoding": "chunked" } : { "content-length": `${size}` };
    const req = request({ host: "127.0.0.1", port, method: "POST", path, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", () => resolve(-1));
    const chunk = Buffer.alloc(256, 97);
    for (let sent = 0; sent < size; sent += chunk.length) req.write(chunk);
    req.end();
  });
}

/** Echoes the method, path and body back as JSON, after `?delay=` milliseconds. */
const echo = async (request: Request) => {
  const url = new URL(request.url);
  await new Promise((resolve) => setTimeout(resolve, Number(url.searchParams.get("delay") ?? 0)));
  const body = request.method === "GET" ? null : await request.text();
  return Response.json({ method: request.method, path: url.pathname, body }, { status: 201 });
};

for (const { name, listen } of LISTENS) {
  describe(`transport on ${name}`, () => {
    test("answers on a Unix socket", async () => {
      const dir = mkdtempSync(join(tmpdir(), "fv-transport-"));
      const listener = await listen({ unix: join(dir, "t.sock"), maxBody: MAX }, echo);
      try {
        assert.equal(listener.port, undefined);
        const reply = await send(join(dir, "t.sock"), "POST", "/v0/x?delay=300", { a: 1 });
        assert.deepEqual(reply, {
          status: 201,
          body: { method: "POST", path: "/v0/x", body: '{"a":1}' },
        });
      } finally {
        await listener.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test("answers on 127.0.0.1 at the free port it picked", async () => {
      const listener = await listen({ hostname: "127.0.0.1", port: 0, maxBody: MAX }, echo);
      try {
        assert.ok(listener.port && listener.port > 0);
        const res = await fetch(`http://127.0.0.1:${listener.port}/page`);
        assert.equal(res.status, 201);
        assert.deepEqual(await res.json(), { method: "GET", path: "/page", body: null });
      } finally {
        await listener.stop();
      }
    });

    test("answers 413 to a body past maxBody, declared or streamed", async () => {
      const listener = await listen({ hostname: "127.0.0.1", port: 0, maxBody: MAX }, echo);
      try {
        const port = listener.port ?? 0;
        assert.equal(await post(port, MAX, false), 201);
        assert.equal(await post(port, 64 * MAX, false), 413);
        assert.equal(await post(port, 64 * MAX, true), 413);
        assert.equal(await post(port, MAX / 2, true), 201);
      } finally {
        await listener.stop();
      }
    });

    test("a handler that answers without reading the body never takes it in", async () => {
      let seen = 0;
      const refuse = async () => {
        seen++;
        return new Response("no", { status: 403 });
      };
      const listener = await listen({ hostname: "127.0.0.1", port: 0, maxBody: 1 << 30 }, refuse);
      try {
        const status = await post(listener.port ?? 0, 8 * 1024 * 1024, true);
        assert.ok(status === 403 || status === -1, `status ${status}`);
        assert.equal(seen, 1);
      } finally {
        await listener.stop();
      }
    });

    test("stop closes a request still being held", async () => {
      const dir = mkdtempSync(join(tmpdir(), "fv-transport-"));
      let release = () => {};
      let arrived = () => {};
      const holding = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      const hold = () => {
        arrived();
        return new Promise<Response>((resolve) => {
          release = () => resolve(new Response("late"));
        });
      };
      const listener = await listen({ unix: join(dir, "t.sock"), maxBody: MAX }, hold);
      const held = send(join(dir, "t.sock"), "GET", "/slow").catch((e) => e);
      await holding;
      const t0 = Date.now();
      await listener.stop();
      assert.ok(Date.now() - t0 < 2_000, "stop waited for the held request");
      assert.ok((await held) instanceof Error);
      release();
      rmSync(dir, { recursive: true, force: true });
    });
  });
}
