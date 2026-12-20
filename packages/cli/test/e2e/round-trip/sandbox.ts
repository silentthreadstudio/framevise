/**
 * The round-trip sandbox (proof 2): one temp folder per host session. It holds a HOME, the host's
 * config folders inside it, an engine home, a `bin` folder with the host and a `framevise` shim,
 * and the round-trip film, with framevise installed into the film folder for that host. The host
 * and every `framevise` call see only this folder: never the real HOME, ~/.claude, ~/.opencode,
 * ~/.config/opencode or the real engine home.
 * OpenCode's file tools (read, glob, grep, edit) are denied any path outside it. That is not a
 * jail: a shell command the owner approves can still reach the whole disk.
 *
 * `session.sh` starts the host there with a clean environment (`env -i`), so nothing in the
 * owner's shell (keys, XDG paths, rc files) reaches the session, and records the host's PID for
 * the kill test.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { enginePaths, writeRegistry } from "@framevise/engine/client";
import { stopEngine } from "../../core/helpers.ts";

export { stopEngine };

export type Host = "claude" | "opencode";
export const HOSTS: readonly Host[] = ["claude", "opencode"];

/** The round-trip film's `film.json` id: its gates are `rt.research` and `rt.concept`. */
export const SLUG = "rt";

/** Each host's built-in subagent, which the film's steps name so the main session delegates. */
export const SUBAGENT: Record<Host, string> = { claude: "general-purpose", opencode: "general" };

const MAIN = join(import.meta.dirname, "..", "..", "..", "src", "main.ts");
/** The engine's journal module, run in a child process by its path: never imported. */
const JOURNAL = join(
  import.meta.dirname,
  ...["..", "..", "..", "..", "engine", "src", "journal", "index.ts"],
);

/**
 * The owner's Claude login, passed from the owner's shell into each Claude run by name only: the
 * harness never writes, logs or prints its value.
 */
export const TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";

/** An instruction file put in the film folder before install (research "Verify live" item 5). */
export type Memory = "claude-md" | "claude-local-md";
const MEMORY_FILE: Record<Memory, string> = {
  "claude-md": "CLAUDE.md",
  "claude-local-md": "CLAUDE.local.md",
};

export interface Sandbox {
  root: string;
  host: Host;
  /** The session's HOME; the host's config folders live inside it. */
  home: string;
  /** On the session's PATH first: the host, `framevise` and the `fv` link the installer adds. */
  bin: string;
  /** FRAMEVISE_HOME: the journal, the engine's lock and its log. */
  engineHome: string;
  /** The round-trip film, which is also the project framevise is installed into. */
  film: string;
  /** Starts the host in the film; extra arguments go to the host (`--continue`). */
  session: string;
  /** Written by `session.sh`: the host's PID, which leads its process group. */
  hostPid: string;
  /** The whole environment the host and `framevise` run with. */
  env: Record<string, string>;
}

/** Two gated stages, each delegated to the host's own subagent and loading `fv-directing`. */
export function roundTripFilm(host: Host): unknown {
  const stage = (id: string, refs: string[], expects: string) => ({
    id,
    agent: SUBAGENT[host],
    skill: "fv-directing",
    refs,
    expects: [expects],
    allowedJobs: [],
    gate: id,
  });
  return {
    mode: "film",
    stages: [
      stage("research", [], "research/subject.md"),
      stage("concept", ["research/subject.md"], "concepts.md"),
    ],
  };
}

/** `value` quoted for sh. */
export function sh(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The sandbox's paths and environment under `root`, from the record `createSandbox` wrote. */
export function openSandbox(root: string): Sandbox {
  return JSON.parse(readFileSync(join(root, "sandbox.json"), "utf8")) as Sandbox;
}

export interface SandboxOptions {
  host: Host;
  /** The host binary linked into `bin` (a fake one in tests). */
  hostBin: string;
  /** Where the sandbox goes; a new temp folder by default. Short: the engine socket lives in it. */
  root?: string;
  memory?: Memory;
  /** OpenCode's model for the session, `provider/model`, written to the sandbox's global config. */
  model?: string;
  /** Another host installed into the same film too (research "Verify live" item 4). */
  also?: { host: Host; bin: string };
  /** The runtime `framevise` runs on, and so the engine it autostarts; this one by default. */
  runtime?: string;
  /**
   * Claude only: install the opt-in Stop hook (`--stop-hook`, research "Verify live" item 10),
   * and have the `framevise` shim log each `hook stop` call, read back by `hookCalls`.
   */
  stopHook?: boolean;
}

/** One `framevise hook stop` call the host made, as the sandbox's shim logged it. */
export interface HookCall {
  exit: number;
  /** The hook input's `stop_hook_active`: Claude is already continuing because of this hook. */
  active: boolean;
  /** The start of the input's `last_assistant_message`. */
  message: string;
}

const HOOK_LOG = "hook.log";

/**
 * Builds the sandbox and installs framevise into the film for `host` (project scope, D7) through
 * the real binary. Throws with the installer's output when it fails.
 */
export function createSandbox(options: SandboxOptions): Sandbox {
  const { host } = options;
  const runtime = options.runtime ?? process.execPath;
  const root = options.root ?? mkdtempSync(join(tmpdir(), `fv-rt-${host}-`));
  const home = join(root, "home");
  const sandbox: Sandbox = {
    root,
    host,
    home,
    bin: join(root, "bin"),
    engineHome: join(root, "fv"),
    film: join(root, "film"),
    session: join(root, "session.sh"),
    hostPid: join(root, "host.pid"),
    env: {
      HOME: home,
      PATH: [join(root, "bin"), dirname(runtime), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(
        ":",
      ),
      FRAMEVISE_HOME: join(root, "fv"),
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_CACHE_HOME: join(home, ".cache"),
      // Set, so nothing reaches the owner's default login. A temp HOME has no login Keychain and
      // `/login` fails there: the session takes CLAUDE_CODE_OAUTH_TOKEN from the owner's shell.
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      DISABLE_AUTOUPDATER: "1",
      SHELL: "/bin/zsh",
      LANG: process.env.LANG ?? "en_US.UTF-8",
      USER: process.env.USER ?? "",
      LOGNAME: process.env.LOGNAME ?? process.env.USER ?? "",
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
    },
  };
  for (const dir of [home, sandbox.bin, sandbox.film]) mkdirSync(dir, { recursive: true });
  if (Buffer.byteLength(enginePaths(sandbox.engineHome).socket) > 103) {
    throw new Error(`${root} is too long for the engine socket: pass a shorter root`);
  }

  symlinkSync(options.hostBin, join(sandbox.bin, host));
  const cli = `${sh(runtime)} ${sh(MAIN)} "$@"`;
  // The hook's input arrives on stdin: kept, handed on, and logged with the exit code, one line.
  const logHook = [
    'if [ "$1 $2" = "hook stop" ]; then',
    `  input=$(cat | tr '\\n' ' ')`,
    `  printf '%s' "$input" | ${cli}`,
    "  code=$?",
    `  printf '{"exit":%s,"input":%s}\\n' "$code" "\${input:-null}" >> ${sh(join(root, HOOK_LOG))}`,
    "  exit $code",
    "fi",
  ];
  writeScript(
    join(sandbox.bin, "framevise"),
    [
      `export FRAMEVISE_HOME=${sh(sandbox.engineHome)}`,
      ...(options.stopHook ? logHook : []),
      `exec ${cli}`,
    ].join("\n"),
  );
  if (host === "opencode") {
    const config = join(home, ".config", "opencode");
    const global = {
      ...(options.model ? { model: options.model } : {}),
      permissions: [
        // A global `shell * ask`, so the session shows whether the project's `framevise *`
        // allow holds under it (item 9).
        { action: "shell", resource: "*", effect: "ask" },
        // OpenCode lets read, glob, grep and edit reach any path by default, and a free model's
        // provider then sees what they return: keep those tools inside the sandbox.
        { action: "external_directory", resource: "*", effect: "deny" },
        { action: "external_directory", resource: `${realpathSync(root)}/*`, effect: "allow" },
      ],
    };
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, "opencode.jsonc"), `${JSON.stringify(global, null, 2)}\n`);
  }

  writeFileSync(join(sandbox.film, "film.json"), `${JSON.stringify({ id: SLUG })}\n`);
  if (options.memory) {
    writeFileSync(
      join(sandbox.film, MEMORY_FILE[options.memory]),
      "# Notes\n\nThis folder is a framevise round-trip test film.\n",
    );
  }
  writeRegistry([{ dir: sandbox.film, definition: roundTripFilm(host) }], sandbox.engineHome);
  install(sandbox, host, options.stopHook ? ["--stop-hook"] : []);
  if (options.also) {
    symlinkSync(options.also.bin, join(sandbox.bin, options.also.host));
    install(sandbox, options.also.host);
  }

  const vars = Object.entries(sandbox.env).map(([k, v]) => `${k}=${sh(v)}`);
  const passed = ["TERM", "COLORTERM", "TERM_PROGRAM", ...(host === "claude" ? [TOKEN] : [])];
  // OpenCode would otherwise join the owner's background service, with the owner's config.
  const flags = host === "opencode" ? " --standalone" : "";
  writeScript(
    sandbox.session,
    [
      ...(host === "claude"
        ? [
            `if [ -z "$${TOKEN}" ]; then`,
            `  echo "export ${TOKEN} first (make one with: claude setup-token)" >&2; exit 1`,
            "fi",
          ]
        : []),
      `cd ${sh(sandbox.film)} || exit 1`,
      `echo $$ > ${sh(sandbox.hostPid)}`,
      `exec env -i ${[...vars, ...passed.map((k) => `${k}="$${k}"`)].join(" ")} ${sh(join(sandbox.bin, host))}${flags} "$@"`,
    ].join("\n"),
  );
  writeFileSync(join(root, "sandbox.json"), `${JSON.stringify(sandbox, null, 2)}\n`);
  return sandbox;
}

/** Installs framevise for `host` into the film with the sandbox's environment. */
function install(sandbox: Sandbox, host: Host, flags: string[] = []): unknown {
  const args = ["install", "--host", host, ...flags, "--json"];
  const out = execFileSync(join(sandbox.bin, "framevise"), args, {
    cwd: sandbox.film,
    env: sandbox.env,
    encoding: "utf8",
  });
  return JSON.parse(out);
}

/** Every `framevise hook stop` call logged in a `stopHook` sandbox, oldest first. */
export function hookCalls(sandbox: Sandbox): HookCall[] {
  const log = join(sandbox.root, HOOK_LOG);
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const { exit, input } = JSON.parse(line) as { exit: number; input: unknown };
      const fields = (input ?? {}) as {
        stop_hook_active?: unknown;
        last_assistant_message?: unknown;
      };
      return {
        exit,
        active: fields.stop_hook_active === true,
        message: String(fields.last_assistant_message ?? "").slice(0, 200),
      };
    });
}

/** The engine's PID from its lock, or undefined when none holds the engine home. */
export function enginePid(sandbox: Sandbox): number | undefined {
  const { lock } = enginePaths(sandbox.engineHome);
  if (!existsSync(lock)) return undefined;
  return (JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid;
}

/**
 * The kill test's blow: SIGKILL to the host's process group (its PID leads it, as a terminal job)
 * and to the engine. Returns the PIDs it signalled; one already gone is left out.
 */
export function killAll(sandbox: Sandbox): { host?: number; engine?: number } {
  const killed: { host?: number; engine?: number } = {};
  if (existsSync(sandbox.hostPid)) {
    const pid = Number(readFileSync(sandbox.hostPid, "utf8").trim());
    if (signal(-pid, "SIGKILL") || signal(pid, "SIGKILL")) killed.host = pid;
  }
  const engine = enginePid(sandbox);
  if (engine !== undefined && signal(engine, "SIGKILL")) killed.engine = engine;
  return killed;
}

/** What the journal holds for the round-trip film: each record's latest state, and every decision. */
export interface JournalRows {
  gates: unknown[];
  decisions: { gate_id: string; seq: number; decision: unknown }[];
  submissions: unknown[];
  notes: unknown[];
}

/**
 * Stops the engine (it holds the journal's only lock), then reads the journal in a child process
 * through the engine's own module, reached by its path: the CLI never imports engine internals.
 */
export async function readJournal(sandbox: Sandbox): Promise<JournalRows> {
  await stopEngine(sandbox.engineHome);
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const j = (await import(process.env.JOURNAL)).openJournal(process.env.JOURNAL_FILE);
       const f = process.env.FILM;
       console.log(JSON.stringify({ gates: j.gates(f), decisions: j.decisions(f),
         submissions: j.submissions(f), notes: j.notes(f) }));
       j.close();`,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        JOURNAL,
        JOURNAL_FILE: enginePaths(sandbox.engineHome).journal,
        FILM: SLUG,
      },
    },
  );
  return JSON.parse(out) as JournalRows;
}

function signal(pid: number, name: NodeJS.Signals): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

function writeScript(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}
