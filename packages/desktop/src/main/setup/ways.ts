/**
 * The three ways to have framevise, as the command tells them: which is set up for which chat, and
 * what one for all his projects brings with it. Nothing is written by asking.
 */
import type { SetupHost } from "../../preload/bridge.ts";
import { HOSTS, run } from "./folder.ts";

/** It reads a few small files. */
const ASK_MS = 10_000;

export interface Ways {
  /** Its own folder, where it is set up. */
  folder?: string;
  /** Other folders that are set up. */
  projects: string[];
  /** The chat that `framevise` alone opens, once he chose. */
  opens?: SetupHost;
  user: { for: SetupHost[]; dirs: Record<SetupHost, string>; says: Record<SetupHost, string> };
}

const hostsOf = (list: unknown): SetupHost[] =>
  Array.isArray(list) ? HOSTS.filter((host) => list.includes(host)) : [];

/** Undefined where the command does not tell: then only a folder of its own is offered. */
export async function askWays(
  program: readonly string[],
  env: NodeJS.ProcessEnv,
  home: string,
): Promise<Ways | undefined> {
  const { out } = await run([...program, "install", "--ways", "--json"], env, home, ASK_MS);
  try {
    const { ways, opens } = JSON.parse(out) as {
      ways: Record<string, unknown>[];
      opens?: unknown;
    };
    const [host] = hostsOf([opens]);
    const way = (scope: string) => ways.find((one) => one.scope === scope);
    const [folder, project, user] = [way("folder"), way("project"), way("user")];
    const [dirs, says] = [user?.dirs, user?.says] as Partial<Record<SetupHost, string>>[];
    const others = (project?.set_up ?? []) as { dir: string }[];
    if (!HOSTS.every((host) => dirs?.[host] && says?.[host])) return undefined;
    return {
      ...(hostsOf(folder?.hosts).length > 0 ? { folder: String(folder?.dir) } : {}),
      ...(host ? { opens: host } : {}),
      projects: others.map(({ dir }) => String(dir)),
      user: { for: hostsOf(user?.hosts), dirs, says } as Ways["user"],
    };
  } catch {
    return undefined;
  }
}
