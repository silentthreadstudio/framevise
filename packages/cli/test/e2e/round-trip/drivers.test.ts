/** The Claude driver against a fake `claude` that prints stream-json, and the process-group kill. */
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claude, exec, loadedSkill } from "./drivers.ts";
import { createSandbox, type Sandbox, stopEngine, TOKEN } from "./sandbox.ts";

const EVENTS = [
  { type: "system", subtype: "init", session_id: "s1" },
  {
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      model: "claude-sonnet-5-5",
      content: [{ type: "tool_use", id: "t1", name: "Skill", input: { skill: "fv-directing" } }],
    },
  },
  {
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "t1", content: "Base directory: x" }],
    },
  },
  {
    type: "assistant",
    parent_tool_use_id: "t2",
    message: { model: "claude-haiku-5", content: [{ type: "text", text: "ok" }] },
  },
];

async function withFake(body: string, fn: (sandbox: Sandbox) => Promise<void>): Promise<void> {
  const fakes = mkdtempSync(join(tmpdir(), "fv-rt-fake-"));
  const fake = join(fakes, "claude");
  writeFileSync(
    fake,
    `#!/bin/sh\n[ "$1" = --version ] && { echo "2.1.353 (Claude Code)"; exit 0; }\n${body}\n`,
  );
  chmodSync(fake, 0o755);
  const sandbox = createSandbox({ host: "claude", hostBin: fake });
  const saved = process.env[TOKEN];
  try {
    await fn(sandbox);
  } finally {
    if (saved === undefined) delete process.env[TOKEN];
    else process.env[TOKEN] = saved;
    await stopEngine(sandbox.engineHome);
    rmSync(sandbox.root, { recursive: true, force: true });
    rmSync(fakes, { recursive: true, force: true });
  }
}

const lines = EVENTS.map((e) => `echo '${JSON.stringify(e)}'`).join("\n");
const result = `echo "{\\"type\\":\\"result\\",\\"session_id\\":\\"s1\\",\\"result\\":\\"token:$([ -n "$${TOKEN}" ] && echo yes)\\"}"`;

test("a claude run reads its calls, results, text and subagent models", { timeout: 60_000 }, () =>
  withFake(`${lines}\n${result}`, async (sandbox) => {
    process.env[TOKEN] = "fake-token";
    const turn = await claude.run(sandbox, "go", { timeoutMs: 30_000 });
    assert.equal(turn.session, "s1");
    assert.ok(loadedSkill(turn, "fv-directing"));
    assert.equal(turn.calls[0]?.output, "Base directory: x");
    assert.equal(turn.text, "token:yes", "the token reaches the host");
    assert.deepEqual(turn.models, ["claude-sonnet-5-5"]);
    assert.deepEqual(turn.subModels, ["claude-haiku-5"]);
  }),
);

test("a claude run refuses to start without the owner's token", { timeout: 60_000 }, () =>
  withFake(lines, async (sandbox) => {
    delete process.env[TOKEN];
    await assert.rejects(claude.run(sandbox, "go", { timeoutMs: 30_000 }), /not set/);
  }),
);

test("a run past its timeout is killed with its whole process group", {
  timeout: 30_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-rt-exec-"));
  try {
    const pidFile = join(dir, "child.pid");
    const run = await exec("/bin/sh", ["-c", `sleep 30 & echo $! > ${pidFile}; wait`], {
      cwd: dir,
      env: process.env,
      timeoutMs: 500,
    });
    assert.equal(run.timedOut, true);
    const child = Number(readFileSync(pidFile, "utf8"));
    assert.throws(() => process.kill(child, 0), "the background child is gone too");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
