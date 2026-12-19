/**
 * The transport port on each adapter this runtime loads: Bun loads `Bun.serve` and the Node twin,
 * Node only the twin. Each serves a Unix socket and a loopback TCP port, and holds a slow answer.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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
      const listener = await listen({ unix: join(dir, "t.sock") }, echo);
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
      const listener = await listen({ hostname: "127.0.0.1", port: 0 }, echo);
      try {
        assert.ok(listener.port && listener.port > 0);
        const res = await fetch(`http://127.0.0.1:${listener.port}/page`);
        assert.equal(res.status, 201);
        assert.deepEqual(await res.json(), { method: "GET", path: "/page", body: null });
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
      const listener = await listen({ unix: join(dir, "t.sock") }, hold);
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
