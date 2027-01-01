/** The gate itself, run on a repo of a few files, where a runner alone would read as green. */
import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPTS = join(import.meta.dirname, "..");
const BUN_TEST = 'import { describe, expect, test } from "bun:test";\n';
const NODE_TEST = 'import { describe, it, test } from "node:test";\n';

// The gate runs Bun's tests through the root `test` script: the small repo has the real one.
const { test: bunTest } = JSON.parse(
  readFileSync(join(SCRIPTS, "..", "package.json"), "utf8"),
).scripts;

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
  const manifest = { private: true, type: "module", scripts: { test: bunTest } };
  const all = { "package.json": JSON.stringify(manifest), ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const nodePackage = (source: string) => ({
  "packages/p/package.json":
    '{ "type": "module", "scripts": { "test:node": "node --test a.mjs" } }',
  "packages/p/a.mjs": NODE_TEST + source,
});

function gate(step: string, files: Record<string, string>, env: Record<string, string> = {}) {
  const done = spawnSync(process.execPath, ["scripts/gate.ts", step], {
    cwd: repo(files),
    encoding: "utf8",
    env: { ...process.env, FV_TWICE: "", ...env },
    timeout: 60_000,
  });
  return { status: done.status, output: `${done.stdout}\n${done.stderr}` };
}

const failedAt = (step: string) => `gate: FAILED at ${step}; did not run:`;

describe("a focused test", () => {
  test.each([
    ["test.only", 'test.only("o", () => {});'],
    ["describe.only", 'describe.only("d", () => { test("o", () => {}); });'],
    ["it.only", 'describe("g", () => { test.only("o", () => {}); });'],
  ])("fails bun's step by file, with %s", (_, focused) => {
    const source = `${BUN_TEST}${focused}\ntest("other", () => { expect(1).toBe(2); });\n`;

    const found = gate("test", { "b.test.ts": source });

    expect(found.status).not.toBe(0);
    expect(found.output).toContain("b.test.ts:2");
    expect(found.output).toContain(failedAt("test"));
  });

  test.each([
    ["test.only", 'test.only("lone", () => {});', "lone"],
    ["an only option", 'test("lone", { only: true }, () => {});', "lone"],
    ["describe.only", 'describe.only("suite", () => { it("in", () => {}); });', "suite"],
    [
      "it.only",
      'describe("g", () => { it.only("in", () => {}); it("out", () => {}); });',
      "g > in",
    ],
  ])("fails node's step by name, with %s", (_, source, name) => {
    const found = gate("test:node", nodePackage(`${source}\ntest("other", () => {});\n`));

    expect(found.status).not.toBe(0);
    expect(found.output).toMatch(new RegExp(`focused \\(only\\) in node-p: .*a\\.mjs: ${name}\\b`));
    expect(found.output).toContain(failedAt("test:node"));
  });
});

describe("a node test that failed, with FV_TWICE", () => {
  const twice = { FV_TWICE: "1" };
  const shaky = `import { existsSync, writeFileSync } from "node:fs";
test("shaky", () => { if (!existsSync("seen")) { writeFileSync("seen", ""); throw new Error("x"); } });
`;

  test("runs once more, and is named", () => {
    const found = gate("test:node", nodePackage(shaky), twice);

    expect(found.status).toBe(0);
    expect(found.output).toMatch(/::warning::passed only the second time: .*a\.mjs/);
  });

  test.each([
    ["is broken", 'test("bad", () => { throw new Error("x"); });'],
    ["stands beside a focused one", `${shaky}test.only("o", () => {});`],
    [
      "cannot be found again",
      `if (!existsSync("seen")) { test("gone", () => { throw new Error("x"); }); }\n${shaky}`,
    ],
    ["is in a file that exits 0", `${shaky}test("bye", () => { process.exit(0); });`],
  ])("still fails where it %s", (_, source) => {
    const found = gate("test:node", nodePackage(source), twice);

    expect(found.status).not.toBe(0);
    expect(found.output).toContain(failedAt("test:node"));
  });

  test("is found in its own file where a helper called `test`", () => {
    const helped = (source: string) => ({
      ...nodePackage(""),
      "packages/p/package.json":
        '{ "type": "module", "scripts": { "test:node": "node --test \\"test/*.test.mjs\\"" } }',
      "packages/p/test/helpers/own.mjs":
        'import { test } from "node:test";\nexport const own = (name, run) => test(name, run);\n',
      "packages/p/test/b.test.mjs": `import { own } from "./helpers/own.mjs";\n${source}`,
    });
    const first = shaky.replace('test("shaky"', 'own("shaky"');

    const found = gate("test:node", helped(first), twice);
    expect(found.status).toBe(0);
    expect(found.output).toMatch(/passed only the second time: .*b\.test\.mjs/);

    const broken = 'own("bad", () => { throw new Error("x"); });';
    expect(gate("test:node", helped(broken), twice).status).not.toBe(0);
  });

  test("is not run again without it", () => {
    expect(gate("test:node", nodePackage(shaky)).status).not.toBe(0);
  });
});

describe("a node test file that exits 0 part way", () => {
  const never = 'test("never", () => { throw new Error("x"); });';
  const later = "await new Promise((r) => setTimeout(r, 100));";

  test.each([
    ["before anything is reported", `test("bye", () => { process.exit(0); });\n${never}`],
    [
      "after tests were reported",
      `test("ok", () => {});\ntest("bye", async () => { ${later} process.exit(0); });\n${never}`,
    ],
  ])("fails, %s", (_, source) => {
    const found = gate("test:node", nodePackage(source));

    expect(found.status).not.toBe(0);
    expect(found.output).toContain("a.mjs called process.exit(0)");
    expect(found.output).toContain(failedAt("test:node"));
  });

  test("leaves a child the test forks free to exit 0", () => {
    const source = `import { fork } from "node:child_process";
test("child", async () => {
  const child = fork(new URL("child.mjs", import.meta.url));
  const code = await new Promise((r) => child.on("exit", r));
  if (code !== 0) throw new Error("child " + code);
});
`;

    const found = gate("test:node", {
      ...nodePackage(source),
      "packages/p/child.mjs": "process.exit(0);\n",
    });

    expect(found.status).toBe(0);
  });
});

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
  await Bun.sleep(120_000);
}, 130_000);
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
  60_000,
);
