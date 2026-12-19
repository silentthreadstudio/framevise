/**
 * `framevise install --host claude|opencode [--scope user] [--check]` (plan § 5): writes the host's
 * agents, skills and loop rules (D26: framevise-owned files, never AGENTS.md or CLAUDE.md), records
 * them in `.fv/install.json` and the answers in `.fv/profile.json`. Per project by default (D7).
 * `--check` writes nothing and exits 4 naming each drifted path.
 *
 * The answers: `--no-permissions` leaves the CLI allow rules out, `--stop-hook` opts in to the
 * Claude Code Stop hook (D6), `--model` sets the host's model (a Claude alias or `claude-…` id; an
 * OpenCode `provider/model#variant`). A flag left out keeps the answer saved in `.fv/profile.json`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { ClaudeModel, Host, InstallScope, OpenCodeModel } from "@framevise/spec";
import type { Command, Input } from "../../main.ts";
import { EXIT, type Outcome, UsageError } from "../../output/index.ts";
import { type Context, check, type Given, install } from "./run.ts";
import { Refusal } from "./scope.ts";
import type { Ask } from "./sync.ts";

/** The repo root, which holds `agents/` and `skills/`; passed to the host adapters as their source. */
const SOURCE_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));

const PACKAGE = new URL("../../../package.json", import.meta.url);

/** Asks on the terminal (stderr, so stdout stays one JSON value); none with `--json` or no TTY. */
function terminalAsk(json: boolean): Ask | undefined {
  if (json || !process.stdin.isTTY || !process.stdout.isTTY) return undefined;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return /^y(?:es)?$/i.test((await rl.question(question)).trim());
    } finally {
      rl.close();
    }
  };
}

/** This process's context: the project from `--film` or the working folder. */
export function context(values: Input["values"]): Context {
  const film = values.film as string | undefined;
  if (film === "") throw new UsageError("--film needs a folder: pass --film <dir>");
  const ask = terminalAsk(values.json === true);
  return {
    project: resolve(process.cwd(), film ?? "."),
    home: homedir(),
    env: process.env,
    source: SOURCE_ROOT,
    version: (JSON.parse(readFileSync(PACKAGE, "utf8")) as { version: string }).version,
    ...(ask ? { ask } : {}),
  };
}

export function parseScope(raw: unknown): InstallScope {
  const scope = InstallScope.safeParse(raw ?? "project");
  if (!scope.success)
    throw new UsageError(`--scope takes project or user, not ${JSON.stringify(raw)}`);
  return scope.data;
}

export function parseHost(raw: unknown): Host | undefined {
  if (raw === undefined) return undefined;
  const host = Host.safeParse(raw);
  if (!host.success)
    throw new UsageError(`--host takes claude or opencode, not ${JSON.stringify(raw)}`);
  return host.data;
}

/** A refusal exits 3 with its message; anything else is thrown on. */
export async function refusing(run: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Refusal) {
      return { body: { error: "refused", message: e.message }, exit: EXIT.refused };
    }
    throw e;
  }
}

const USAGE =
  "--host claude|opencode [--scope project|user] [--check] [--no-permissions] [--stop-hook] [--model <model>] [--film <dir>] [--json]";

/**
 * The answers given as flags, the model checked in the host's form before it is written. A flag not
 * given is left out, so the answer saved in `.fv/profile.json` stands.
 */
function answers(host: Host | undefined, values: Input["values"]): Given {
  const model = values.model as string | undefined;
  const stopHook = values["stop-hook"] === true;
  if (host === "opencode" && stopHook) {
    throw new UsageError("--stop-hook is for --host claude: OpenCode has no blocking stop hook");
  }
  if (model !== undefined) {
    if (host === undefined) throw new UsageError("--model needs --host");
    const form = host === "claude" ? ClaudeModel : OpenCodeModel;
    const parsed = form.safeParse(model);
    if (!parsed.success) {
      throw new UsageError(`--model ${JSON.stringify(model)}: ${parsed.error.issues[0]?.message}`);
    }
  }
  return {
    ...(values["no-permissions"] === true ? { permissions: false } : {}),
    ...(stopHook ? { stopHook: true } : {}),
    ...(model === undefined ? {} : { model }),
  };
}

const installCommand: Command = {
  usage: USAGE,
  options: {
    host: { type: "string" },
    scope: { type: "string" },
    check: { type: "boolean" },
    "no-permissions": { type: "boolean" },
    "stop-hook": { type: "boolean" },
    model: { type: "string" },
  },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise install ${USAGE}`);
      const host = parseHost(values.host);
      const scope = parseScope(values.scope);
      const given = answers(host, values);
      const ctx = context(values);
      if (values.check === true) {
        const result = check(ctx, { scope, answers: given, ...(host ? { host } : {}) });
        return { body: result, exit: result.ok ? EXIT.ok : EXIT.misses };
      }
      if (host === undefined) throw new UsageError(`framevise install ${USAGE}`);
      return { body: await install(ctx, { host, scope, answers: given }) };
    }),
};

export default installCommand;
