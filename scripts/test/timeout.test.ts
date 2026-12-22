import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

/** A bare `bun test` of one file, as a contributor types it. */
function bunTest(cwd: string, file: string) {
  const done = spawnSync(process.execPath, ["test", file], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
  });
  return { status: done.status, out: `${done.stdout}${done.stderr}` };
}

describe("the default test limit", () => {
  test("lets a bare bun test run past 5 s, node:test and bun:test alike", () => {
    const { status, out } = bunTest(ROOT, "./scripts/test/fixtures/slow.ts");

    expect(out).toContain(" 2 pass");
    expect(status).toBe(0);
  }, 90_000);

  // The repo's own bunfig.toml and preload, with only the number made short.
  test("fails a test that hangs, by name, and the run ends", () => {
    const dir = mkdtempSync(join(tmpdir(), "fv-timeout-"));
    try {
      const preload = "scripts/test/preload.ts";
      const source = readFileSync(join(ROOT, preload), "utf8");
      const short = source.replace(/setDefaultTimeout\([\d_]+\)/, "setDefaultTimeout(1_000)");
      expect(short).not.toBe(source);
      mkdirSync(join(dir, "scripts/test"), { recursive: true });
      writeFileSync(join(dir, preload), short);
      cpSync(join(ROOT, "bunfig.toml"), join(dir, "bunfig.toml"));
      cpSync(join(ROOT, "scripts/test/fixtures/hang.ts"), join(dir, "hang.ts"));

      const { status, out } = bunTest(dir, "./hang.ts");

      expect(out).toContain("(fail) waits for what never comes");
      expect(out).toContain("(fail) waits for a child that never ends");
      expect(out).toContain("timed out after 1000ms");
      expect(out).toContain("killed 1 dangling process");
      expect(out).toContain(" 1 pass");
      expect(out).toContain(" 2 fail");
      expect(status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
