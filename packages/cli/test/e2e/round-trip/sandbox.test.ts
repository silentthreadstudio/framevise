/** The round-trip sandbox with a fake host: what it installs and what the session starts with. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stopEngine } from "../../core/helpers.ts";
import {
  createSandbox,
  type Host,
  hookCalls,
  type Sandbox,
  type SandboxOptions,
} from "./sandbox.ts";

const VERSION: Record<Host, string> = { claude: "2.1.353 (Claude Code)", opencode: "v2.6.4" };

/** A fake host: prints its version, else its arguments, folder and environment. */
async function withSandbox(
  host: Host,
  fn: (sandbox: Sandbox) => Promise<void>,
  options: Partial<SandboxOptions> = {},
): Promise<void> {
  const fakes = mkdtempSync(join(tmpdir(), "fv-rt-fake-"));
  const fake = join(fakes, host);
  writeFileSync(
    fake,
    `#!/bin/sh\n[ "$1" = --version ] && { echo "${VERSION[host]}"; exit 0; }\necho "ARGS $*"\necho "PWD $(pwd)"\nenv\n`,
  );
  chmodSync(fake, 0o755);
  const model = host === "opencode" ? { model: "opencode/deepseek-v4.1-flash-free" } : {};
  const sandbox = createSandbox({ host, hostBin: fake, ...model, ...options });
  try {
    await fn(sandbox);
  } finally {
    await stopEngine(sandbox.engineHome);
    rmSync(sandbox.root, { recursive: true, force: true });
    rmSync(fakes, { recursive: true, force: true });
  }
}

/** Runs `file` with `env` in `cwd`, `input` on stdin; resolves with its stdout and PID. */
function run(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string) {
  return new Promise<{ code: number; stdout: string; pid: number }>((resolve) => {
    const child = execFile(file, args, { cwd, env }, (error, stdout) => {
      const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
      resolve({ code, stdout, pid: child.pid ?? -1 });
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/** The `KEY=value` lines a fake host printed. */
function envOf(stdout: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0 && /^[A-Z_][A-Z0-9_]*$/.test(line.slice(0, eq)))
      vars.set(line.slice(0, eq), line.slice(eq + 1));
  }
  return vars;
}

test(
  "a claude sandbox installs the loop into the film and its framevise reaches the film",
  {
    timeout: 60_000,
  },
  () =>
    withSandbox("claude", async (sandbox) => {
      assert.ok(existsSync(join(sandbox.film, ".claude", "rules", "fv-loop.md")));
      const next = await run(
        join(sandbox.bin, "framevise"),
        ["next", "--json"],
        sandbox.film,
        sandbox.env,
      );
      assert.equal(next.code, 0, next.stdout);
      const step = JSON.parse(next.stdout) as { step: string; agent: string; skill: string };
      assert.deepEqual(
        { step: step.step, agent: step.agent, skill: step.skill },
        { step: "research", agent: "general-purpose", skill: "fv-directing" },
      );
    }),
);

test(
  "session.sh starts the host in the film with the sandbox's environment only",
  {
    timeout: 60_000,
  },
  () =>
    withSandbox("claude", async (sandbox) => {
      const owner = {
        ...process.env,
        FV_CANARY: "owner",
        HOME: "/Users/owner",
        TERM: "xterm",
        CLAUDE_CODE_OAUTH_TOKEN: "fake-token",
      };
      const session = await run(sandbox.session, ["--continue"], tmpdir(), owner);
      assert.equal(session.code, 0, session.stdout);
      const env = envOf(session.stdout);
      assert.match(session.stdout, /^ARGS --continue$/m);
      assert.ok(session.stdout.includes(`PWD ${realpathSync(sandbox.film)}`), session.stdout);
      assert.equal(env.get("FV_CANARY"), undefined, "nothing from the owner's shell leaks in");
      assert.equal(env.get("TERM"), "xterm", "the terminal type is passed through");
      assert.equal(env.get("CLAUDE_CODE_OAUTH_TOKEN"), "fake-token", "the login is passed through");
      for (const key of ["HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME", "FRAMEVISE_HOME"]) {
        assert.ok(env.get(key)?.startsWith(`${sandbox.root}/`), `${key}=${env.get(key)}`);
      }
      assert.equal(readFileSync(sandbox.hostPid, "utf8").trim(), String(session.pid));
    }),
);

test(
  "a claude session.sh refuses to start without the owner's login token",
  { timeout: 60_000 },
  () =>
    withSandbox("claude", async (sandbox) => {
      const owner = { ...process.env };
      delete owner.CLAUDE_CODE_OAUTH_TOKEN;
      const session = await run(sandbox.session, [], tmpdir(), owner);
      assert.equal(session.code, 1);
      assert.doesNotMatch(session.stdout, /^ARGS/m, "the host never starts");
      assert.equal(existsSync(sandbox.hostPid), false);
    }),
);

test(
  "an opencode sandbox starts it standalone under a global shell ask, its tools kept inside it",
  {
    timeout: 60_000,
  },
  () =>
    withSandbox("opencode", async (sandbox) => {
      assert.ok(existsSync(join(sandbox.film, ".opencode", "fv-loop.md")));
      const global = JSON.parse(
        readFileSync(join(sandbox.home, ".config", "opencode", "opencode.jsonc"), "utf8"),
      );
      assert.deepEqual(global.permissions, [
        { action: "shell", resource: "*", effect: "ask" },
        { action: "external_directory", resource: "*", effect: "deny" },
        {
          action: "external_directory",
          resource: `${realpathSync(sandbox.root)}/*`,
          effect: "allow",
        },
      ]);
      assert.equal(global.model, "opencode/deepseek-v4.1-flash-free");
      const session = await run(sandbox.session, [], tmpdir(), process.env);
      assert.match(session.stdout, /^ARGS --standalone$/m);
    }),
);

test(
  "a stop-hook sandbox installs claude's Stop hook and logs each call the hook answers",
  { timeout: 60_000 },
  () =>
    withSandbox(
      "claude",
      async (sandbox) => {
        const settings = JSON.parse(
          readFileSync(join(sandbox.film, ".claude", "settings.json"), "utf8"),
        );
        const atStop = settings.hooks.Stop.flatMap((one: { hooks: { command: string }[] }) =>
          one.hooks.map(({ command }) => command),
        );
        assert.ok(atStop.includes("framevise hook stop"), atStop.join(", "));
        const cli = join(sandbox.bin, "framevise");
        mkdirSync(join(sandbox.film, "research"));
        writeFileSync(join(sandbox.film, "research", "subject.md"), "# Subject\n");
        for (const args of [
          ["submit", "research"],
          ["gate", "open", "research"],
        ]) {
          const step = await run(cli, [...args, "--json"], sandbox.film, sandbox.env);
          assert.equal(step.code, 0, step.stdout);
        }
        const stop = (active: boolean) =>
          run(
            cli,
            ["hook", "stop"],
            sandbox.film,
            sandbox.env,
            JSON.stringify({
              stop_hook_active: active,
              last_assistant_message: "ok",
            }),
          );
        assert.equal((await stop(false)).code, 2, "a pending gate blocks the stop");
        assert.equal((await stop(true)).code, 0, "stop_hook_active lets it through");
        assert.deepEqual(hookCalls(sandbox), [
          { exit: 2, active: false, message: "ok" },
          { exit: 0, active: true, message: "ok" },
        ]);
      },
      { stopHook: true },
    ),
);
