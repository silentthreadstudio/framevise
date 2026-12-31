/**
 * What the installer reads from the machine: the host's version (D28 refuses OpenCode below its
 * floor), the shipped `release.json` when there is one, the CLI name to write (D15) and whether
 * `framevise` is on the PATH.
 */
import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { type Host, OPENCODE_FLOOR, type ReleaseManifest, validateRelease } from "@framevise/spec";
import { linkAlias, probeAlias } from "../../alias/index.ts";
import { word } from "../../engine-link/copy.ts";
import { Refusal } from "./scope.ts";

/** The first executable `name` on `path`, or undefined. */
export function which(name: string, path: string): string | undefined {
  for (const dir of path.split(delimiter)) {
    if (dir === "") continue;
    const file = join(resolve(dir), name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {}
  }
  return undefined;
}

export const NAMES: Record<Host, string> = { claude: "Claude Code", opencode: "OpenCode" };

/** The host's program; OpenCode is also looked for in ~/.opencode/bin. */
export function programOf(host: Host, env: NodeJS.ProcessEnv, home: string): string | undefined {
  const fallback = join(home, ".opencode", "bin", "opencode");
  return (
    which(host, env.PATH ?? "") ??
    (host === "opencode" && existsSync(fallback) ? fallback : undefined)
  );
}

/** The host's MAJOR.MINOR.PATCH from `<host> --version`. */
export function hostVersion(host: Host, env: NodeJS.ProcessEnv, home: string): string {
  const bin = programOf(host, env, home);
  if (bin === undefined) {
    throw new Refusal(`${NAMES[host]} is not installed: no ${host} on the PATH`);
  }
  let out: string;
  try {
    out = execFileSync(bin, ["--version"], {
      encoding: "utf8",
      env,
      timeout: 15_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    throw new Refusal(`${bin} --version failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(out);
  if (!m) throw new Refusal(`${bin} --version printed no version: ${JSON.stringify(out.trim())}`);
  return [m[1], m[2], m[3]].map(Number).join(".");
}

const parts = (version: string) => version.split(".").map(Number);

function below(version: string, floor: string): boolean {
  const [a, b] = [parts(version), parts(floor)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

/** Refuses OpenCode older than the release's floor, or 2.6.4 without a release (D28). */
export function checkFloor(
  host: Host,
  version: string,
  release: ReleaseManifest | undefined,
): void {
  if (host !== "opencode") return;
  const floor = release?.floors.opencode ?? OPENCODE_FLOOR;
  if (below(version, floor)) {
    throw new Refusal(
      `OpenCode ${version} is older than ${floor}, the oldest framevise installs into: upgrade OpenCode, then run this again`,
    );
  }
}

/** `release.json` at the source root, checked with `validateRelease`; undefined when none ships. */
export function readRelease(source: string): ReleaseManifest | undefined {
  const file = join(source, "release.json");
  if (!existsSync(file)) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Refusal(`${file} is not valid JSON`);
  }
  const issues = validateRelease(json);
  if (issues.length > 0) {
    throw new Refusal(`${file}: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  }
  return json as ReleaseManifest;
}

const realOf = (dir: string) => {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
};

/** Where `bun link` puts a command, as Bun says it; its default when no Bun answers. */
function bunBin(env: NodeJS.ProcessEnv, home: string): string {
  const bun = process.versions.bun ? process.execPath : which("bun", env.PATH ?? "");
  if (bun !== undefined) {
    try {
      const out = execFileSync(bun, ["pm", "bin", "-g"], {
        cwd: home,
        encoding: "utf8",
        env,
        timeout: 15_000,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (out !== "") return out;
    } catch {}
  }
  return join(home, ".bun", "bin");
}

/**
 * The one command that puts `framevise` on this PATH, the one a host started from here gets;
 * undefined when it is there already. It links the command into a folder, adds that folder to the
 * PATH, or both: a checkout at `source` with `bun link`, the compiled program (`built`) in
 * `~/.local/bin`, which needs no password. No shell profile is read or written.
 */
export function pathFix(
  env: NodeJS.ProcessEnv,
  home: string,
  source: string,
  built = false,
): string | undefined {
  const path = env.PATH ?? "";
  if (which("framevise", path) !== undefined) return undefined;
  const bin = built ? join(home, ".local", "bin") : bunBin(env, home);
  const link = built
    ? `mkdir -p ${word(bin)} && ln -sfn ${word(join(source, "bin", "framevise"))} ${word(join(bin, "framevise"))}`
    : `bun link --cwd=${word(join(source, "packages", "cli"))}`;
  const reached = path.split(delimiter).some((dir) => dir !== "" && realOf(dir) === realOf(bin));
  const add = `export PATH=${word(bin)}:"$PATH"`;
  if (reached) return link;
  return existsSync(join(bin, "framevise")) ? add : `${link} && ${add}`;
}

export interface Cli {
  name: "fv" | "framevise";
  /** Set when update took out our `fv` link because another `fv` is on the PATH. */
  removed?: string;
}

const isOurLink = (file: string) => {
  try {
    return lstatSync(file).isSymbolicLink() && readlinkSync(file) === "framevise";
  } catch {
    return false;
  }
};

/** The name to write, decided without touching the bin folder (`probeAlias`). */
export function probeCli(env: NodeJS.ProcessEnv): Cli["name"] {
  const path = env.PATH ?? "";
  const binary = which("framevise", path);
  return binary === undefined ? "framevise" : probeAlias(dirname(binary), path);
}

/**
 * Links `fv` beside the `framevise` found on the PATH (none found: no link, `framevise`). When
 * `unshadow` is set and the answer is `framevise` while our old link is still there, another `fv`
 * appeared on the PATH: the link is taken out so it no longer hides that `fv`. Called only once
 * every refusal has passed.
 */
export function linkCli(env: NodeJS.ProcessEnv, unshadow: boolean): Cli {
  const path = env.PATH ?? "";
  const binary = which("framevise", path);
  if (binary === undefined) return { name: "framevise" };
  const binDir = dirname(binary);
  const name = linkAlias(binDir, path);
  const link = join(binDir, "fv");
  if (name === "framevise" && unshadow && isOurLink(link)) {
    unlinkSync(link);
    return { name, removed: link };
  }
  return { name };
}
