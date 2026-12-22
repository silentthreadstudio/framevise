/** The gate itself, run on a repo of a few files, where a runner alone would read as green. */
import { afterAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPTS = join(import.meta.dirname, "..");
const BUN_TEST = 'import { test } from "bun:test";\n';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "fv-gate-repo-"));
  roots.push(root);
  cpSync(SCRIPTS, join(root, "scripts"), {
    recursive: true,
    filter: (path) => !path.endsWith("/test"),
  });
  const all = { "package.json": '{ "private": true, "type": "module" }', ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const failedAt = (step: string) => `gate: FAILED at ${step}; did not run:`;

test.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)(
  "%s to the gate alone stops its runner and ends FAILED",
  async (signal, code) => {
    // The test writes its PID, then waits far longer than the gate may take to stop it.
    const source = `${BUN_TEST}import { writeFileSync } from "node:fs";
test("waits", async () => {
  writeFileSync("pid", String(process.pid));
  await Bun.sleep(30_000);
}, 40_000);
`;
    const root = repo({ "w.test.ts": source });
    const running = spawn(process.execPath, ["scripts/gate.ts", "test"], { cwd: root });
    let output = "";
    running.stdout.on("data", (text) => {
      output += text;
    });
    const ended = new Promise((resolve) =>
      (running as unknown as EventEmitter).on("close", resolve),
    );
    const pidFile = join(root, "pid");
    while (!existsSync(pidFile) || !Number(await Bun.file(pidFile).text())) await Bun.sleep(50);
    const runner = Number(await Bun.file(pidFile).text());

    running.kill(signal);

    expect(await ended).toBe(code);
    expect(output).toContain(failedAt("test"));
    expect(() => process.kill(runner, 0)).toThrow();
  },
  20_000,
);
