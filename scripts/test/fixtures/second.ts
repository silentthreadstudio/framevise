// Not run by `bun test` on its own: timeout.test.ts runs it, so that slow.ts is the third file.
import { test } from "node:test";

test("a quick test of the second file", () => {});
