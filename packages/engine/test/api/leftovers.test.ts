/**
 * The private files a start makes before renaming them into place (`owned.ts`): the next start
 * clears the ones a killed engine left, a failed start leaves none, and nothing else is touched.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe } from "node:test";
import { JournalBusyError, serve } from "../../src/api/index.ts";
import { test } from "../helpers/spawning.ts";
import { withHome } from "./helpers.ts";

/** Leaves a socket file at `path`, as a killed engine does: closing removes only the bound name. */
async function deadSocket(path: string): Promise<void> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(`${path}-bound`, resolve));
  renameSync(`${path}-bound`, path);
  await new Promise((resolve) => server.close(resolve));
}

/** What is in `home` besides the journal's own files. */
const beside = (home: string) =>
  readdirSync(home)
    .filter((name) => !name.startsWith("journal."))
    .sort();

describe("an engine's private files", () => {
  test("a start clears the ones left in its home and nothing else", () =>
    withHome(async ({ home, root }) => {
      writeFileSync(join(home, ".0123abcd"), "a dead engine's token");
      await deadSocket(join(home, ".deadbeef"));
      const outside = join(root, "outside");
      writeFileSync(outside, "the owner's");
      symlinkSync(outside, join(home, ".aaaaaaaa"));
      mkdirSync(join(home, ".bbbbbbbb"));
      const others = [".ABCDEF12", ".1234567", ".123456789", "x.12345678", ".12345678x", ".env"];
      for (const name of others) writeFileSync(join(home, name), "");

      const engine = await serve({ home, log: () => {} });
      await engine.stop();

      const kept = [".aaaaaaaa", ".bbbbbbbb", ...others, "films.json"].sort();
      assert.deepEqual(beside(home), kept);
      assert.equal(existsSync(outside), true);
    }));

  test(
    "a leftover that cannot be removed does not stop the clearing",
    {
      skip: process.platform !== "darwin",
    },
    () =>
      withHome(async ({ home }) => {
        // Listed first, and under the flag macOS refuses to remove it.
        const stuck = join(home, ".00000000");
        for (const name of [".00000000", ".11111111", ".ffffffff"]) {
          writeFileSync(join(home, name), "");
        }
        execFileSync("chflags", ["uchg", stuck]);
        try {
          const engine = await serve({ home, log: () => {} });
          await engine.stop();

          assert.deepEqual(beside(home), [".00000000", "films.json"]);
        } finally {
          execFileSync("chflags", ["nouchg", stuck]);
        }
      }),
  );

  test("a start that is refused the journal clears nothing", () =>
    withHome(async ({ home }) => {
      const engine = await serve({ home, log: () => {} });
      try {
        writeFileSync(join(home, ".cccccccc"), "being made");
        await assert.rejects(serve({ home, log: () => {} }), JournalBusyError);
        assert.equal(existsSync(join(home, ".cccccccc")), true);
      } finally {
        await engine.stop();
      }
    }));

  test("a start that fails after its socket is placed leaves nothing behind", () =>
    withHome(async ({ home }) => {
      // A folder that is not empty where the lock goes: the last step of the start fails.
      mkdirSync(join(home, "engine.lock", "kept"), { recursive: true });

      await assert.rejects(serve({ home, log: () => {} }));

      assert.deepEqual(beside(home), ["engine.lock", "films.json"]);
      // Or the cleanup of this home would read it as a lock.
      rmSync(join(home, "engine.lock"), { recursive: true });
    }));
});
