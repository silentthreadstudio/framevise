/**
 * The seam between `framevise install --host claude --stop-hook` and Claude Code: the exact hook
 * command written to `.claude/settings.json`, run through a shell the way Claude runs it, and the
 * texts Claude Code is given. A temp HOME and a fake `claude` binary; no real host session.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { withRig } from "./helpers.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

interface Shell {
  code: number;
  stdout: string;
  stderr: string;
}

/** Writes an executable `sh` script at `file`. */
function script(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

/** Runs `command` through `/bin/sh -c` in `cwd` with `env`, `input` on its stdin. */
function sh(command: string, cwd: string, env: NodeJS.ProcessEnv, input = ""): Promise<Shell> {
  return new Promise((resolve) => {
    const child = execFile("/bin/sh", ["-c", command], { cwd, env }, (error, stdout, stderr) => {
      resolve({
        code: error ? Number((error as { code?: unknown }).code ?? 1) : 0,
        stdout,
        stderr,
      });
    });
    child.stdin?.end(input);
  });
}

/** What Claude Code sends a Stop hook on stdin. */
const stopInput = (active: boolean) =>
  JSON.stringify({ session_id: "s1", hook_event_name: "Stop", stop_hook_active: active });

test("the installed Stop hook command, run through a shell, blocks only on a pending gate", () =>
  withRig(async ({ root, home, film }) => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    script(join(bin, "framevise"), `exec "${process.execPath}" "${MAIN}" "$@"`);
    script(join(bin, "claude"), 'echo "2.1.353 (Claude Code)"');
    const userHome = join(root, "user");
    mkdirSync(userHome);
    const env = { HOME: userHome, PATH: `${bin}:/usr/bin:/bin`, FRAMEVISE_HOME: home };

    const installed = await sh("framevise install --host claude --stop-hook --json", film, env);
    assert.equal(installed.code, 0, installed.stdout);
    const settings = JSON.parse(readFileSync(join(film, ".claude/settings.json"), "utf8"));
    // Beside the guard that every folder with the six steps has.
    const commands = (settings.hooks.Stop as { hooks: { command: string }[] }[]).flatMap((entry) =>
      entry.hooks.map((one) => one.command),
    );
    const command = "framevise hook stop";
    assert.ok(commands.includes(command), commands.join());

    // The texts Claude Code gets: the director holds its process, and the trust caveat is said.
    const director = readFileSync(join(film, ".claude/agents/fv-director.md"), "utf8");
    assert.match(director, /# Your process \(`fv-directing`\)/);
    const rules = readFileSync(join(film, ".claude/rules/fv-loop.md"), "utf8");
    assert.match(rules, /allow rules until the owner trusts the folder/);
    const { notes } = JSON.parse(installed.stdout) as { notes: string[] };
    assert.match(notes.join("\n"), /allow rules until you trust the folder/);

    const outside = join(root, "elsewhere");
    mkdirSync(outside);
    const away = await sh(command, outside, env, stopInput(false));
    assert.equal(away.code, 0, away.stderr);
    assert.equal(existsSync(enginePaths(home).lock), false, "no engine started outside a film");

    assert.equal((await sh(command, film, env, stopInput(false))).code, 0);
    assert.equal((await sh("framevise submit research --json", film, env)).code, 0);
    assert.equal((await sh("framevise gate open research --json", film, env)).code, 0);
    const blocked = await sh(command, film, env, stopInput(false));
    assert.equal(blocked.code, 2, blocked.stdout);
    assert.match(blocked.stderr, /framevise gate wait toy\.research --json/);
    assert.equal((await sh(command, film, env, stopInput(true))).code, 0);
  }));
