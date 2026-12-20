/**
 * The proof 2 round-trip harness (T10), run by hand on the owner's Mac with the real hosts:
 *
 *   bun packages/cli/test/e2e/round-trip/rt.ts setup <claude|opencode> [--memory claude-md|claude-local-md]
 *   bun packages/cli/test/e2e/round-trip/rt.ts checks <claude|opencode>
 *   bun packages/cli/test/e2e/round-trip/rt.ts scripted <claude|opencode> <out> [--budget <s>] [--only <item>]
 *   bun packages/cli/test/e2e/round-trip/rt.ts kill <root>
 *   bun packages/cli/test/e2e/round-trip/rt.ts collect <root> <out>
 *   bun packages/cli/test/e2e/round-trip/rt.ts clean <root>
 *
 * `setup` builds a sandbox (see sandbox.ts) and prints the commands for the session. `checks` runs
 * the research's "Verify live in P2" checks that need no model in a throwaway sandbox; `scripted`
 * runs those that need one (scripted.ts), resuming a batch in `<out>`. `kill` is
 * the kill test's blow. `collect` copies the journal rows, the engine log and the host's
 * transcripts out of a sandbox; `clean` removes the sandbox, its host login included.
 */
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { which } from "../../../src/commands/install/host.ts";
import {
  createSandbox,
  HOSTS,
  type Host,
  killAll,
  type Memory,
  openSandbox,
  readJournal,
  type Sandbox,
  stopEngine,
} from "./sandbox.ts";
import { runScripted } from "./scripted.ts";

/** proof 2 runs on this OpenCode only, at the path D28 names. */
const OPENCODE = { version: "2.6.4", bin: join(homedir(), ".opencode", "bin", "opencode") };

/** The session's OpenCode model: free on OpenCode 2.6.4, with no key and no login. */
export const OPENCODE_MODEL = "opencode/deepseek-v4.1-flash-free";

/** The real host binary on this Mac. */
function realHost(host: Host): string {
  const bin = host === "claude" ? which("claude", process.env.PATH ?? "") : OPENCODE.bin;
  if (bin === undefined || !existsSync(bin)) throw new Error(`${host} is not installed`);
  return bin;
}

/** Runs a command in the sandbox's film with its environment, a minute at most. */
function inFilm(sandbox: Sandbox, file: string, args: string[]): SpawnSyncReturns<string> {
  return spawnSync(file, args, {
    cwd: sandbox.film,
    env: sandbox.env,
    encoding: "utf8",
    timeout: 60_000,
  });
}

function hostVersion(host: Host, bin: string): string {
  const out = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15_000 }).stdout.trim();
  if (host === "opencode" && !out.includes(OPENCODE.version)) {
    throw new Error(`proof 2 runs on OpenCode ${OPENCODE.version} only (D28); ${bin} is ${out}`);
  }
  return out;
}

function setup(host: Host, memory: Memory | undefined): unknown {
  const bin = realHost(host);
  const version = hostVersion(host, bin);
  const model = host === "opencode" ? OPENCODE_MODEL : undefined;
  const sandbox = createSandbox({
    host,
    hostBin: bin,
    ...(memory ? { memory } : {}),
    ...(model ? { model } : {}),
  });
  const rt = `bun ${resolve(import.meta.filename)}`;
  return {
    root: sandbox.root,
    host,
    version,
    ...(model ? { model } : {}),
    session: sandbox.session,
    restart: `${sandbox.session} --continue`,
    decide: `${join(sandbox.bin, "framevise")} gate decide <gate_id> <approve|changes> --note <text>`,
    kill: `${rt} kill ${sandbox.root}`,
    collect: `${rt} collect ${sandbox.root} <out>`,
    clean: `${rt} clean ${sandbox.root}`,
  };
}

/** The research's model-free checks: items 1 and 2 (OpenCode) and 6's validation (Claude). */
function checks(host: Host): unknown {
  const bin = realHost(host);
  const sandbox = createSandbox({ host, hostBin: bin });
  const out = (r: SpawnSyncReturns<string>) => ({
    exit: r.status,
    stdout: r.stdout.trim(),
    stderr: r.stderr.trim(),
  });
  try {
    const result: Record<string, unknown> = { version: hostVersion(host, bin) };
    if (host === "claude") {
      for (const dir of [".claude/skills", ".claude/agents"]) {
        result[`plugin validate ${dir}`] = out(inFilm(sandbox, bin, ["plugin", "validate", dir]));
      }
      return result;
    }
    const opencode = (...args: string[]) => inFilm(sandbox, bin, [...args, "--standalone"]);
    const agents = JSON.parse(opencode("debug", "agents").stdout) as { id: string; mode: string }[];
    result.agents = agents.map((a) => `${a.id} (${a.mode})`);
    result["debug config"] = out(opencode("debug", "config"));
    const logs = join(sandbox.env.XDG_DATA_HOME as string, "opencode", "log");
    result["log warnings"] = existsSync(logs)
      ? readdirSync(logs).flatMap((f) =>
          readFileSync(join(logs, f), "utf8")
            .split("\n")
            .filter((line) => /\bWARN|deprecat|unknown field|V1/i.test(line)),
        )
      : [];
    return result;
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
}

async function collect(sandbox: Sandbox, out: string): Promise<unknown> {
  mkdirSync(out, { recursive: true });
  const journal = await readJournal(sandbox);
  writeFileSync(join(out, "journal.json"), `${JSON.stringify(journal, null, 2)}\n`);
  const { log } = enginePaths(sandbox.engineHome);
  if (existsSync(log)) cpSync(log, join(out, "engine.log"));
  const files: string[] = [];
  if (sandbox.host === "claude") {
    const projects = join(sandbox.env.CLAUDE_CONFIG_DIR as string, "projects");
    if (existsSync(projects)) cpSync(projects, join(out, "claude-projects"), { recursive: true });
    files.push("claude-projects/");
  } else {
    const bin = join(sandbox.bin, "opencode");
    const list = inFilm(sandbox, bin, ["session", "list", "--format", "json", "--standalone"]);
    for (const { id } of JSON.parse(list.stdout || "[]") as { id: string }[]) {
      const exported = inFilm(sandbox, bin, ["session", "export", id, "--standalone"]);
      writeFileSync(join(out, `opencode-${id}.json`), exported.stdout);
      files.push(`opencode-${id}.json`);
    }
  }
  const decisions: Record<string, number> = {};
  for (const d of journal.decisions) decisions[d.gate_id] = (decisions[d.gate_id] ?? 0) + 1;
  return { out, files, decisions };
}

const USAGE =
  "usage: rt.ts setup|checks <claude|opencode> | scripted <claude|opencode> <out> [--budget <s>] [--only <item>] | kill|clean <root> | collect <root> <out>";

async function main([command, arg, ...rest]: string[]): Promise<unknown> {
  if (command === "setup" || command === "checks" || command === "scripted") {
    const host = HOSTS.find((h) => h === arg);
    if (host === undefined) throw new Error(USAGE);
    if (command === "checks") return checks(host);
    if (command === "scripted") {
      const [out, ...flags] = rest;
      const options: { budgetMs?: number; only?: number } = {};
      for (let i = 0; i < flags.length; i += 2) {
        const value = Number(flags[i + 1]);
        if (!(value > 0)) throw new Error(USAGE);
        if (flags[i] === "--budget") options.budgetMs = value * 1000;
        else if (flags[i] === "--only") options.only = value;
        else throw new Error(USAGE);
      }
      if (out === undefined) throw new Error(USAGE);
      const bins = { claude: realHost("claude"), opencode: realHost("opencode") };
      hostVersion("opencode", bins.opencode);
      return runScripted(host, bins, resolve(out), options);
    }
    const [flag, memory] = rest;
    if (
      flag !== undefined &&
      (flag !== "--memory" || !["claude-md", "claude-local-md"].includes(memory ?? ""))
    ) {
      throw new Error(USAGE);
    }
    return setup(host, memory as Memory | undefined);
  }
  if (arg === undefined || !existsSync(join(arg, "sandbox.json"))) throw new Error(USAGE);
  const sandbox = openSandbox(arg);
  if (command === "kill") return killAll(sandbox);
  if (command === "collect" && rest[0] !== undefined) return collect(sandbox, resolve(rest[0]));
  if (command === "clean") {
    await stopEngine(sandbox.engineHome);
    rmSync(sandbox.root, { recursive: true, force: true });
    return { removed: sandbox.root };
  }
  throw new Error(USAGE);
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
