/** A response body that arrives over time, on each transport. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { get, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { test } from "../../helpers/spawning.ts";
import { LISTENS, open, pause, until } from "./helpers.ts";

const CHUNK = 64 * 1024;

/** A body of `chunks` chunks that counts what was taken from it and whether it was cancelled. */
function source(chunks: number) {
  const seen = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (seen.pulled === chunks) return controller.close();
        seen.pulled++;
        controller.enqueue(new Uint8Array(CHUNK).fill(97));
      },
      cancel() {
        seen.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { seen, body };
}

const TCP = { hostname: "127.0.0.1", port: 0, maxBody: 1024 };

for (const { name, listen } of LISTENS) {
  describe(`streaming on ${name}`, () => {
    test("sends what a body that never ends has, and cancels it when the client goes", async () => {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        start: (c) => c.enqueue(new TextEncoder().encode("data: 1\n\n")),
        cancel: () => {
          cancelled = true;
        },
      });
      const listener = await listen(TCP, async () => new Response(body));
      try {
        const { socket, head } = await open(listener.port ?? 0, "/");
        let text = head;
        socket.on("data", (c: Buffer) => {
          text += c.toString();
        });
        socket.resume();
        await until(() => text.includes("data: 1"), "the first event");
        socket.destroy();
        await until(() => cancelled, "the body cancelled");
      } finally {
        await listener.stop();
      }
    });

    test("answers a HEAD without reading a body that never ends", async () => {
      const listener = await listen(TCP, async () => new Response(source(-1).body));
      try {
        const status = await new Promise<number>((resolve, reject) => {
          const to = { host: "127.0.0.1", port: listener.port, method: "HEAD", path: "/" };
          request(to, (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          })
            .on("error", reject)
            .end();
        });
        assert.equal(status, 200);
      } finally {
        await listener.stop();
      }
    });

    test("takes no more from a body than a slow client can hold", async () => {
      const { seen, body } = source(4_096);
      const listener = await listen(TCP, async () => new Response(body));
      try {
        const { socket } = await open(listener.port ?? 0, "/");
        // Time to take more, if it did: a slow machine takes less in it and can only make this pass.
        await pause(500);
        assert.ok(seen.pulled < 512, `${seen.pulled} chunks of 4096 taken while paused`);
        socket.destroy();
        await until(() => seen.cancelled, "the body cancelled");
      } finally {
        await listener.stop();
      }
    });

    test("sends a whole streamed body over a Unix socket too", async () => {
      const dir = mkdtempSync(join(tmpdir(), "fv-stream-"));
      const listener = await listen({ unix: join(dir, "s.sock"), maxBody: 1024 }, async () => {
        return new Response(source(64).body);
      });
      try {
        const length = await new Promise<number>((resolve, reject) => {
          get({ socketPath: join(dir, "s.sock"), path: "/" }, (res) => {
            let count = 0;
            res.on("data", (c: Buffer) => {
              count += c.length;
            });
            res.on("end", () => resolve(count));
          }).on("error", reject);
        });
        assert.equal(length, 64 * CHUNK);
      } finally {
        await listener.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test("cuts the connection when a body fails part way", async () => {
      let pulls = 0;
      const listener = await listen(TCP, async () => {
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (pulls++ === 0) return controller.enqueue(new Uint8Array(8));
            await pause(20);
            controller.error(new Error("gone"));
          },
        });
        return new Response(body);
      });
      try {
        const whole = await new Promise<boolean>((resolve) => {
          get({ host: "127.0.0.1", port: listener.port, path: "/" }, (res) => {
            res.resume();
            res.on("error", () => {});
            res.on("close", () => resolve(res.complete));
          }).on("error", () => resolve(false));
        });
        assert.equal(whole, false);
      } finally {
        await listener.stop();
      }
    });
  });
}
