// Not run by `bun test` on its own: timeout.test.ts runs it. Both tests outlast Bun's 5 s.
import { test as bunTest } from "bun:test";
import { test as nodeTest } from "node:test";
import { setTimeout } from "node:timers/promises";

nodeTest("a node:test test", () => setTimeout(5_500));
bunTest("a bun:test test", () => setTimeout(5_500));
