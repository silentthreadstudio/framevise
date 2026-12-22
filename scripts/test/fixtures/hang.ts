// Not run by `bun test` on its own: timeout.test.ts runs it under a short default.
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

test("waits for what never comes", () => new Promise<void>(() => {}));

test("waits for a child that never ends", () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  return new Promise((done) => (child as unknown as EventEmitter).on("close", done));
});

test("states its own limit, above the default", { timeout: 30_000 }, () => setTimeout(1_500));
