/** Port allocation: each job gets a port that is free and that no other job holds. */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { describe, test } from "node:test";
import { portPool } from "../../src/jobs/index.ts";

/** Binds `port` on 127.0.0.1 and lets it go; resolves whether that worked. */
function bindable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    (server as unknown as { once(e: "error", l: () => void): void }).once("error", () =>
      resolve(false),
    );
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

describe("port pool", () => {
  test("never hands out a held port twice, and each one is free", async () => {
    const pool = portPool();
    const ports = await Promise.all(Array.from({ length: 10 }, () => pool.allocate()));
    assert.equal(new Set(ports).size, ports.length);
    for (const port of ports) assert.ok(await bindable(port), `port ${port} was taken`);
  });
});
