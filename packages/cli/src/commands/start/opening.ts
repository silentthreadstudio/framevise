/** What `framevise` opens: which programs can, in which folder, and with what words. */
import type { Host } from "@framevise/spec";
import { installedAt } from "../../engine-link/root.ts";
import { ownFolder, ownSetUp, setUpFor } from "../install/folders.ts";
import { NAMES, probeCli, programOf } from "../install/host.ts";
import { allowsCalls, DIRECTOR } from "../install/run.ts";
import { Refusal } from "../install/scope.ts";

export interface From {
  /** The folder it is typed in. */
  cwd: string;
  home: string;
  env: NodeJS.ProcessEnv;
  /** The engine home. */
  engine: string;
}

export interface Opening {
  program: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

const HOSTS: readonly Host[] = ["claude", "opencode"];

const GET: Record<Host, string> = {
  claude: "https://claude.com/claude-code",
  opencode: "https://opencode.ai",
};

/** Where the Director is for `host`: the folder to open in, and whether he is the user's. */
function placeOf(host: Host, { cwd, home, engine }: From) {
  const here = installedAt(cwd);
  if (here !== undefined && setUpFor(here).includes(host)) return { dir: here, everywhere: false };
  if (setUpFor(home, "user").includes(host)) return { dir: cwd, everywhere: true };
  const own = ownSetUp(engine, home);
  if (own !== undefined && setUpFor(own).includes(host)) return { dir: own, everywhere: false };
  return undefined;
}

/**
 * The programs that can be opened with the Director from here, only `asked` when one is asked for.
 * With none it is refused, with the one thing to do.
 */
export function options(from: From, asked?: Host): Host[] {
  const hosts = asked ? [asked] : HOSTS;
  const there = hosts.filter((host) => programOf(host, from.env, from.home) !== undefined);
  if (there.length === 0) {
    const get = hosts.map((host) => `${NAMES[host]} (${GET[host]})`).join(" or ");
    throw new Refusal(`install ${get} first, then run this again`);
  }
  const able = there.filter((host) => placeOf(host, from) !== undefined);
  if (able.length > 0) return able;
  throw new Refusal(
    `the Director is not set up for ${there.map((host) => NAMES[host]).join(" or ")}: run ` +
      `framevise install --host ${there[0]} --scope folder, then this again`,
  );
}

/** What the user himself gives OpenCode for a start; it goes on beside ours. */
function ownConfig(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const text = env.OPENCODE_CONFIG_CONTENT;
  if (!text) return {};
  try {
    const config: unknown = JSON.parse(text);
    if (typeof config === "object" && config !== null) return config as Record<string, unknown>;
  } catch {}
  throw new Refusal("OPENCODE_CONFIG_CONTENT is set and is not JSON: put it right or unset it");
}

/** How `host` is opened with the Director, and with `message` as the first thing said to him. */
export function opening(from: From, host: Host, message: string): Opening {
  const program = programOf(host, from.env, from.home);
  const place = placeOf(host, from);
  if (program === undefined || place === undefined) throw new Error(`${host} cannot be opened`);
  const { dir: cwd, everywhere } = place;
  // The user's settings were left as they are, so what a video needs is said for this start alone.
  const allowed =
    everywhere && allowsCalls(from, host)
      ? ["framevise", ...(probeCli(from.env) === "fv" ? ["fv"] : [])]
      : [];
  if (host === "claude") {
    const settings = {
      permissions: {
        allow: allowed.map((name) => `Bash(${name}:*)`),
        // Only its files: with --add-dir its agents would come first, which bring no hooks.
        additionalDirectories: [ownFolder(from.engine, from.home)],
      },
    };
    const args = [
      ...["--agent", DIRECTOR],
      ...(everywhere ? ["--settings", JSON.stringify(settings)] : []),
      ...(message ? ["--", message] : []),
    ];
    return { program, args, cwd, env: from.env };
  }
  if (message) {
    // OpenCode 2.6.6 sends what comes with `--prompt` before it has read our agents, so its own
    // agent would answer and begin to work.
    throw new Refusal(
      "OpenCode gives a first message to its own agent and not to the Director: run framevise " +
        "without words, and write it to him there",
    );
  }
  const his = ownConfig(from.env);
  const rules = allowed.map((name) => ({
    ...{ action: "shell", resource: `${name} *`, effect: "allow" },
  }));
  const permissions = [...(Array.isArray(his.permissions) ? his.permissions : []), ...rules];
  const config = {
    ...{ ...his, default_agent: DIRECTOR },
    ...(permissions.length > 0 ? { permissions } : {}),
  };
  return {
    program,
    // Without a server of its own, the one in the background answers and never sees the config.
    args: ["--standalone"],
    cwd,
    env: { ...from.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
  };
}
