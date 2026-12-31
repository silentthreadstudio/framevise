/**
 * Where an install lives. Project scope, which framevise's own folder has too: every host path is
 * relative to the project, and the record sits in `<project>/.fv/`. User scope: each host's paths move onto its user config folder
 * (`$CLAUDE_CONFIG_DIR` or `~/.claude/`, `$XDG_CONFIG_HOME/opencode/`), and the record sits in
 * `~/.fv/`.
 */
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { FileWrite } from "@framevise/hosts";
import {
  AbsoluteDir,
  type Host,
  type InstalledHost,
  type InstallRecord,
  type InstallScope,
} from "@framevise/spec";

export class Refusal extends Error {
  override name = "Refusal";
}

export interface Layout {
  scope: InstallScope;
  /** The project, or HOME: `.fv/` sits here, and folders left empty are pruned up to it. */
  base: string;
  /** `.fv/`: `install.json`, `profile.json` and `pending/`. */
  fv: string;
  /** The folder a host's recorded paths are relative to. */
  root(host: Host): string;
  /**
   * Where pruning the folders a host's files leave empty stops (that folder itself stays): the
   * root, or above it the parent of the outermost folder the install recorded creating.
   */
  stop(host: Host): string;
}

export function layout(
  scope: InstallScope,
  project: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Layout {
  if (scope === "project") {
    const fv = join(project, ".fv");
    return { scope, base: project, fv, root: () => project, stop: () => project };
  }
  const xdg = env.XDG_CONFIG_HOME;
  const config = xdg && isAbsolute(xdg) ? xdg : join(home, ".config");
  const roots: Record<Host, () => string> = {
    claude: () => claudeDir(home, env),
    opencode: () => join(config, "opencode"),
  };
  return {
    scope,
    base: home,
    fv: join(home, ".fv"),
    root: (host) => roots[host](),
    stop: (host) => roots[host](),
  };
}

/**
 * Claude Code's user folder: `$CLAUDE_CONFIG_DIR` when set, else `~/.claude`
 * (code.claude.com/docs/en/env-vars). A relative value is refused, not guessed at: it names a
 * different folder from each working folder. The folder must pass the record's own rule, so a
 * control character is refused before any write. Asked only for Claude, so it never blocks OpenCode.
 */
function claudeDir(home: string, env: NodeJS.ProcessEnv): string {
  const dir = env.CLAUDE_CONFIG_DIR;
  if (!dir) return join(home, ".claude");
  const named = `CLAUDE_CONFIG_DIR is ${JSON.stringify(dir)}`;
  if (!isAbsolute(dir)) throw new Refusal(`${named}: set it to an absolute path or unset it`);
  const folder = AbsoluteDir.safeParse(resolve(dir));
  if (!folder.success) throw new Refusal(`${named}: it ${folder.error.issues[0]?.message}`);
  return folder.data;
}

/**
 * A user-scope layout with each installed host's folder as recorded (`root`), and pruning that
 * reaches the outermost folder the install created (`created`). Project scope records neither.
 * A `created` that is not the root or one of its parents is refused here, before any work.
 * A Claude Code record from before `root` was recorded means `~/.claude`, the only folder it
 * could name then: a `CLAUDE_CONFIG_DIR` set since must not send update or uninstall elsewhere.
 */
export function pin(lay: Layout, record: InstallRecord | undefined): Layout {
  if (lay.scope === "project" || record === undefined) return lay;
  const root = (host: Host) => {
    const installed = record.hosts[host];
    if (installed?.root !== undefined) return installed.root;
    return installed && host === "claude" ? join(lay.base, ".claude") : lay.root(host);
  };
  for (const [host, installed] of Object.entries(record.hosts) as [Host, InstalledHost][]) {
    const created = installed.created;
    if (created !== undefined && created !== root(host) && !below(created, root(host))) {
      throw new Refusal(
        `${join(lay.fv, "install.json")}: ${host} created ${created}, which is not ${root(host)} or a folder above it`,
      );
    }
  }
  const stop = (host: Host) => {
    const created = record.hosts[host]?.created;
    return created === undefined ? root(host) : dirname(created);
  };
  return { ...lay, root, stop };
}

/**
 * The outermost missing folder on the way to `dir` (`dir` itself at most), or undefined. Each
 * folder is read with lstat: a link to a missing folder is refused, since creating folders through
 * it would fail half-way.
 */
export function firstMissing(dir: string): string | undefined {
  if (present(dir)) return undefined;
  let missing = dir;
  while (dirname(missing) !== missing && !present(dirname(missing))) missing = dirname(missing);
  return missing;
}

/** Whether `path` is there; a link counts only when its target is there too, else it is refused. */
function present(path: string): boolean {
  try {
    if (!lstatSync(path).isSymbolicLink() || existsSync(path)) return true;
  } catch {
    return false;
  }
  throw new Refusal(`${path} is a link to a missing folder: point it at a folder or remove it`);
}

const PREFIX: Record<Host, string> = { claude: ".claude/", opencode: ".opencode/" };

/**
 * A host plan names its files from a project. For user scope, whose plan holds files alone, each path
 * loses its `.claude/` or `.opencode/` prefix.
 */
export function toScope(lay: Layout, host: Host, plan: readonly FileWrite[]): FileWrite[] {
  if (lay.scope === "project") return [...plan];
  const prefix = PREFIX[host];
  return plan.map((w) => {
    if (w.kind !== "file") throw new Error(`${w.file} ${w.pointer}: a user's own settings stay`);
    return { ...w, path: w.path.startsWith(prefix) ? w.path.slice(prefix.length) : w.path };
  });
}

/** Where a file's new version waits for the owner: `.fv/pending/<path>` (`<host>/<path>` per user). */
export function pendingFile(lay: Layout, host: Host, path: string): string {
  return lay.scope === "project"
    ? join(lay.fv, "pending", path)
    : join(lay.fv, "pending", host, path);
}

/**
 * Where the text of an edited file is kept once framevise is taken out. The host's own folder name is
 * left out of it: Claude Code also reads the skills of a `.claude` that lies deeper.
 */
export function keptFile(lay: Layout, host: Host, path: string): string {
  const prefix = PREFIX[host];
  const plain = path.startsWith(prefix) ? path.slice(prefix.length) : path;
  return join(lay.fv, "kept", host, plain);
}

/** A path as the owner reads it: from the base folder when inside it. */
export function shown(lay: Layout, file: string): string {
  const rel = relative(lay.base, file);
  return rel.startsWith("..") || isAbsolute(rel) ? file : rel.split(sep).join("/");
}

/**
 * Refuses a path that passes through a symbolic link below `root`: framevise writes and deletes
 * plain files only, so a link can never send a write outside the install.
 */
export function guard(root: string, path: string): void {
  let at = root;
  for (const segment of path.split("/")) {
    at = join(at, segment);
    let link: boolean;
    try {
      link = lstatSync(at).isSymbolicLink();
    } catch {
      return;
    }
    if (link) throw new Refusal(`${at} is a symbolic link: framevise writes only plain files`);
  }
}

/** True when `path` is strictly below `dir`, by their spelling. */
export function below(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** `guard` for an absolute `file` that must sit below `stop`. */
export function guardFile(stop: string, file: string): void {
  if (!below(stop, file)) throw new Refusal(`${file} is outside ${stop}`);
  guard(stop, relative(stop, file).split(sep).join("/"));
}

/** A folder's real path, or its spelling when it does not exist. */
export function real(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}
