/** A scenario shares the app's main process, so none of its files may block it on a program. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

test("no scenario waits on a program in the app's main process", () => {
  const files = [...new Glob("**/*.cjs").scanSync(import.meta.dirname)];
  expect(files.length).toBeGreaterThan(0);
  const blocking = files.filter((file) =>
    /\b(execFileSync|execSync|spawnSync|Atomics\.wait)\b/.test(
      readFileSync(join(import.meta.dirname, file), "utf8"),
    ),
  );
  expect(blocking).toEqual([]);
});
