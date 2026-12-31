/**
 * `framevise install --host claude|opencode [--check]` (plan § 5): writes the host's
 * agents, skills and loop rules (D26: framevise-owned files, never AGENTS.md or CLAUDE.md), records
 * them in `.fv/install.json` and the answers in `.fv/profile.json`.
 * The answer says when `framevise` is not on the PATH, with the command that fixes it (`path_fix`,
 * or on stderr without `--json`), and ends with the next step.
 * The folder is written down in the engine home, for `uninstall --everything`.
 * `--check` writes nothing and exits 4 naming each drifted path.
 *
 * The answers: `--no-permissions` leaves the CLI allow rules out, `--stop-hook` opts in to the
 * Claude Code Stop hook (D6), `--model` sets the host's model (a Claude alias or `claude-…` id; an
 * OpenCode `provider/model#variant`). A flag left out keeps the answer saved in `.fv/profile.json`;
 * `--permissions`, `--no-stop-hook` and `--no-model` put a saved answer back to its default.
 *
 * A folder gets the agents and skills for the six steps (`steps/`), with the Director as the one who
 * answers in it; `--new` asks for the same and is kept for those who type it. `--scope` says where:
 * `project`, this folder, is what it is without the flag; `folder`, one of framevise's own, is
 * `~/Framevise` until another is named; `user` writes agents and skills beside the user's own and
 * leaves his settings and the agent that answers him as they are. `--ways` lists the three.
 *
 * `--opens` keeps the host as the one that `framevise` alone opens, as `framevise --with` does: for
 * the app, where he has just chosen it and is not to be asked again at his terminal.
 */
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { BUILT, engineHome, SHIPPED, unfit, VERSION } from "@framevise/engine/client";
import { ClaudeModel, Host, type InstallScope, OpenCodeModel } from "@framevise/spec";
import { escaped } from "../../control/index.ts";
import type { Answer, Command, Input } from "../../main.ts";
import { EXIT, type Outcome, UsageError } from "../../output/index.ts";
import { choose, noteFolder, ownFolder } from "./folders.ts";
import { type Context, check, type Given, install } from "./run.ts";
import { Refusal } from "./scope.ts";
import type { Ask } from "./sync.ts";
import { ways } from "./ways.ts";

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
    source: SHIPPED,
    built: BUILT,
    version: VERSION,
    ...(ask ? { ask } : {}),
    ...(values.json === true
      ? {}
      : { say: (line) => void process.stderr.write(`framevise: ${escaped(line)}\n`) }),
  };
}

/** The three ways to have framevise, as `--scope` names them. */
export const WAYS = ["folder", "project", "user"] as const;
export type Way = (typeof WAYS)[number];

export interface Placed {
  ctx: Context;
  way: Way;
  /** How it is recorded: framevise's own folder is a project like another. */
  scope: InstallScope;
}

/** Where `--scope` and `--film` lead. */
export function placed(values: Input["values"]): Placed {
  const raw = values.scope ?? "project";
  const way = WAYS.find((one) => one === raw);
  if (!way) {
    throw new UsageError(`--scope takes folder, project or user, not ${JSON.stringify(raw)}`);
  }
  const ctx = context(values);
  if (way === "user") {
    if (values.film !== undefined) throw new UsageError("--scope user is for no folder: no --film");
    return { ctx, way, scope: "user" };
  }
  if (way === "project") return { ctx, way, scope: "project" };
  const project = values.film === undefined ? ownFolder(engineHome(), ctx.home) : ctx.project;
  return { ctx: { ...ctx, project }, way, scope: "project" };
}

/** Writes down where it was installed; the folder of its own is remembered as that. */
export function keepPlace({ ctx, way }: Placed): void {
  if (way === "user") return;
  noteFolder(engineHome(), ctx.project);
  if (way === "folder") choose(engineHome(), { folder: ctx.project });
}

export function parseHost(raw: unknown, flag = "--host"): Host | undefined {
  if (raw === undefined) return undefined;
  const host = Host.safeParse(raw);
  if (!host.success)
    throw new UsageError(`${flag} takes claude or opencode, not ${JSON.stringify(raw)}`);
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
  "--host claude|opencode [--scope folder|project|user] [--opens] [--ways] [--new] [--check] [--no-permissions|--permissions] [--stop-hook|--no-stop-hook] [--model <model>|--no-model] [--film <dir>] [--json]";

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

/** The other ways, where a folder is refused for the one that was asked for. */
const INSTEAD: Record<Way, string> = {
  folder:
    "Name one with --film <dir>, or use --scope project in a project, or --scope user for all.",
  project:
    "Or use --scope folder for a folder of framevise's own, or --scope user for all your projects.",
  user: "",
};

/** In a folder that holds the home too, the Director would answer in every project below. */
function ownOnly({ ctx: { project, home }, way }: Placed): void {
  const why = way === "user" ? undefined : unfit(project, home, way);
  if (why) throw new Refusal(`${why} ${INSTEAD[way]}`);
}

/**
 * The answer; for a person, the PATH command is printed by itself, as it is to be typed, and at a
 * terminal the next step is the last line.
 */
function installed(
  body: Omit<Awaited<ReturnType<typeof install>>, "scope"> & { scope: Way },
): Answer {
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
    ways: { type: "boolean" },
    opens: { type: "boolean" },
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
      const given = answers(host, values);
      const place = placed(values);
      const { ctx, scope } = place;
      if (values.ways === true) return { body: ways(ctx, engineHome()) };
      if (values.check === true) {
        const result = check(ctx, { scope, answers: given, ...(host ? { host } : {}) });
        return { body: result, exit: result.ok ? EXIT.ok : EXIT.misses };
      }
      if (host === undefined) throw new UsageError(`framevise install ${USAGE}`);
      ownOnly(place);
      const body = await install(ctx, { host, scope, answers: given });
      keepPlace(place);
      if (values.opens === true) choose(engineHome(), { with: host });
      return installed({ ...body, scope: place.way });
    }),
};

export default installCommand;
