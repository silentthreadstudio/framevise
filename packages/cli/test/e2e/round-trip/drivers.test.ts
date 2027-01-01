/**
 * The drivers against fake hosts: Claude's stream-json, every OpenCode session exported, and the
 * process-group kill.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { claude, exec, exportOpencodeSessions, loadedSkill } from "./drivers.ts";
import { createSandbox, type Host, type Sandbox, stopEngine, TOKEN } from "./sandbox.ts";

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

async function withFake(
  body: string,
  fn: (sandbox: Sandbox) => Promise<void>,
  host: Host = "claude",
): Promise<void> {
  const fakes = mkdtempSync(join(tmpdir(), "fv-rt-fake-"));
  const fake = join(fakes, host);
  const version = host === "claude" ? "2.1.353 (Claude Code)" : "v2.6.4";
  writeFileSync(
    fake,
    `#!/bin/sh\n[ "$1" = --version ] && { echo "${version}"; exit 0; }\n${body}\n`,
  );
  chmodSync(fake, 0o755);
  const sandbox = createSandbox({ host, hostBin: fake });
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

/** An OpenCode export whose one call started a subagent in `child`, if given. */
const opencodeExport = (child?: string) =>
  JSON.stringify({
    messages: child
      ? [
          {
            type: "assistant",
            content: [
              { type: "tool", name: "subagent", state: { metadata: { sessionID: child } } },
            ],
          },
        ]
      : [],
  });

test(
  "every opencode session is exported, the subagent sessions list leaves out included",
  {
    timeout: 60_000,
  },
  () =>
    withFake(
      [
        'case "$1 $2 $3" in',
        `  "session list --format") echo '[{"id":"ses_root"}]' ;;`,
        `  "session export ses_root") echo '${opencodeExport("ses_child")}' ;;`,
        `  "session export ses_child") echo '${opencodeExport("ses_grandchild")}' ;;`,
        `  "session export ses_grandchild") echo '${opencodeExport()}' ;;`,
        "esac",
      ].join("\n"),
      async (sandbox) => {
        const sessions = await exportOpencodeSessions(sandbox);
        assert.deepEqual(
          sessions.map((s) => s.id),
          ["ses_root", "ses_child", "ses_grandchild"],
        );
        assert.equal(sessions[1]?.json.trim(), opencodeExport("ses_grandchild"));
      },
      "opencode",
    ),
);

test("a run past its timeout is killed with its whole process group", {
  timeout: 60_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-rt-exec-"));
  const until = async (ready: () => boolean) => {
    const late = performance.now() + 50_000;
    while (!ready() && performance.now() < late) await new Promise((next) => setImmediate(next));
  };
  // The run's clock stands still until the shell has written the pid.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const pidFile = join(dir, "child.pid");
    const running = exec("/bin/sh", ["-c", `sleep 120 & echo $! > ${pidFile}; wait`], {
      cwd: dir,
      env: process.env,
      timeoutMs: 5_000,
    });
    const written = () => existsSync(pidFile) && readFileSync(pidFile, "utf8").endsWith("\n");
    await until(written);
    mock.timers.tick(5_000);
    const run = await running;
    assert.equal(run.timedOut, true);
    const child = Number(readFileSync(pidFile, "utf8"));
    // The killed orphan answers signal 0 until launchd reaps it, which lags under load.
    const alive = () => {
      try {
        process.kill(child, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until(() => !alive());
    assert.throws(() => process.kill(child, 0), "the background child is gone too");
  } finally {
    mock.timers.reset();
    rmSync(dir, { recursive: true, force: true });
  }
});
