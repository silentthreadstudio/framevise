import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bunTestArgs } from "../gate.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const FIXTURES = "./scripts/test/fixtures";

const testScript = (folder: string): string | undefined =>
  JSON.parse(readFileSync(join(ROOT, folder, "package.json"), "utf8")).scripts?.test;

function bun(args: string[]) {
  const done = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  return { status: done.status, out: `${done.stdout}${done.stderr}` };
}

describe("the default test limit", () => {
  test("holds past 5 s in the third file of a run made as the gate makes it", () => {
    const dir = mkdtempSync(join(tmpdir(), "fv-timeout-"));
    try {
      const files = ["first", "second", "slow"].map((name) => `${FIXTURES}/${name}.ts`);

      const { status, out } = bun([...bunTestArgs(join(dir, "report.xml")), ...files]);

      expect(out).toContain(" 4 pass");
      expect(status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  // The root script's own command, with only the number made short.
  test("fails a test that hangs in a later file, by name, and the run ends", () => {
    const script = testScript(".") ?? "";
    const short = script.replace(/--timeout \d+/, "--timeout 1000");
    expect(short).not.toBe(script);
    const files = ["first", "hang"].map((name) => `${FIXTURES}/${name}.ts`);

    const { status, out } = bun([...short.split(" ").slice(1), ...files]);

    expect(out).toContain("(fail) waits for what never comes");
    expect(out).toContain("(fail) waits for a child that never ends");
    expect(out).toContain("timed out after 1000ms");
    expect(out).toContain("killed 1 dangling process");
    expect(out).toContain(" 2 pass");
    expect(out).toContain(" 2 fail");
    expect(status).toBe(1);
  }, 90_000);

  test("is the same in every package's own test script", () => {
    const own = readdirSync(join(ROOT, "packages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => testScript(join("packages", entry.name)))
      .filter((script) => script !== undefined);

    expect(own.length).toBeGreaterThan(0);
    for (const script of own) expect(script).toBe(testScript(".") as string);
  });
});
