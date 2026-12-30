/**
 * `framevise install --host claude|opencode [--scope user] [--check]` (plan § 5): writes the host's
 * agents, skills and loop rules (D26: framevise-owned files, never AGENTS.md or CLAUDE.md), records
 * them in `.fv/install.json` and the answers in `.fv/profile.json`. Per project by default (D7).
 * The answer says when `framevise` is not on the PATH, with the command that fixes it (`path_fix`,
 * or on stderr without `--json`), and ends with the next step.
 * `--check` writes nothing and exits 4 naming each drifted path.
 *
 * The answers: `--no-permissions` leaves the CLI allow rules out, `--stop-hook` opts in to the
 * Claude Code Stop hook (D6), `--model` sets the host's model (a Claude alias or `claude-…` id; an
 * OpenCode `provider/model#variant`). A flag left out keeps the answer saved in `.fv/profile.json`;
 * `--permissions`, `--no-stop-hook` and `--no-model` put a saved answer back to its default.
 *
 * A folder gets the agents and skills for the six steps (`steps/`), with the Director as the one who
 * answers in it; `--new` asks for the same and is kept for those who type it. A user's own settings
 * hold for every folder and the Director would answer in all of them, so `--scope user` installs the
 * earlier set and refuses `--new`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { ClaudeModel, Host, InstallScope, OpenCodeModel } from "@framevise/spec";
import type { Answer, Command, Input } from "../../main.ts";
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
  "--host claude|opencode [--scope project|user] [--new] [--check] [--no-permissions|--permissions] [--stop-hook|--no-stop-hook] [--model <model>|--no-model] [--film <dir>] [--json]";

/** The answer a flag pair gives: true, false, or undefined when neither is set; both is a usage error. */
function pair(values: Input["values"], yes: string, no: string): boolean | undefined {
  if (values[yes] === true && values[no] === true) {
    throw new UsageError(`--${yes} and --${no} contradict each other: pass one`);
  }
  if (values[yes] === true) return true;
  return values[no] === true ? false : undefined;
}

/**
 * The answers given as flags, the model checked in the host's form before it is written. A flag not
 * given is left out, so the answer saved in `.fv/profile.json` stands.
 */
function answers(host: Host | undefined, values: Input["values"]): Given {
  const permissions = pair(values, "permissions", "no-permissions");
  const stopHook = pair(values, "stop-hook", "no-stop-hook");
  const model = values.model as string | undefined;
  const noModel = values["no-model"] === true;
  if (host === "opencode" && stopHook !== undefined) {
    const flag = stopHook ? "--stop-hook" : "--no-stop-hook";
    throw new UsageError(`${flag} is for --host claude: OpenCode has no blocking stop hook`);
  }
  if (model !== undefined && noModel) {
    throw new UsageError("--model and --no-model contradict each other: pass one");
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
    ...(permissions === undefined ? {} : { permissions }),
    ...(stopHook === undefined ? {} : { stopHook }),
    ...(noModel ? { model: null } : model === undefined ? {} : { model }),
  };
}

/**
 * The answer; for a person, the PATH command is printed by itself, as it is to be typed, and at a
 * terminal the next step is the last line.
 */
function installed(body: Awaited<ReturnType<typeof install>>): Answer {
  const { path_fix: fix, ...rest } = body;
  const said = { lines: [`framevise: next: ${body.next}`] };
  if (fix === undefined) return { body, said };
  const lasts = fix.includes("export PATH=")
    ? " (an export lasts for this terminal; framevise edits no shell profile)"
    : "";
  return {
    body,
    said,
    plain: { body: rest, lines: [`framevise: the PATH command${lasts}:`, `  ${fix}`] },
  };
}

const installCommand: Command = {
  usage: USAGE,
  options: {
    host: { type: "string" },
    scope: { type: "string" },
    new: { type: "boolean" },
    check: { type: "boolean" },
    permissions: { type: "boolean" },
    "no-permissions": { type: "boolean" },
    "stop-hook": { type: "boolean" },
    "no-stop-hook": { type: "boolean" },
    model: { type: "string" },
    "no-model": { type: "boolean" },
  },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise install ${USAGE}`);
      const host = parseHost(values.host);
      const scope = parseScope(values.scope);
      const given = answers(host, values);
      const steps = values.new === true;
      if (steps && scope === "user") {
        throw new UsageError(
          "--new is for one folder: with --scope user the Director would answer in every folder",
        );
      }
      const ctx = context(values);
      if (values.check === true) {
        const result = check(ctx, {
          scope,
          answers: given,
          ...(host ? { host } : {}),
          ...(steps ? { steps } : {}),
        });
        return { body: result, exit: result.ok ? EXIT.ok : EXIT.misses };
      }
      if (host === undefined) throw new UsageError(`framevise install ${USAGE}`);
      // A folder gets the six steps with or without --new; a user's own settings never do.
      const taken = scope === "project";
      return installed(await install(ctx, { host, scope, answers: given, steps: taken }));
    }),
};

export default installCommand;
