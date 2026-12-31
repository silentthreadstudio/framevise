/**
 * `bun scripts/pack/release.ts [app] [--tag v0.1.0]` makes the folder a release needs from the built
 * app (`bun run package` in packages/desktop): `out/release/<version>` with
 *
 *   Framevise-<version>-arm64-mac.zip   the app, for install.sh
 *   Framevise-<version>-arm64.dmg       the app, for a download by hand
 *   install.sh                          the one command
 *   NOTICES                             the licences of what the app holds
 *   SHA256SUMS                          the sums of all of these, which install.sh reads
 *
 * and beside that folder `notes.md`, what CHANGELOG.md says of this version.
 *
 * It uploads nothing. It refuses what would not be a build of the commit it stands on: a tree with
 * changes, an app that is older than the commit or says another version, or a tag that does. The
 * version is `VERSION` of the engine's client; the files' names are electron-builder's.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "../..");
const DESKTOP = join(ROOT, "packages/desktop");
const APP = "Framevise.app";
const PROGRAM = "Contents/Resources/framevise/bin/framevise";

/** What is known of the build that is to be released. */
export interface Build {
  /** `git status --porcelain`. */
  changes: string;
  /** When the commit was made and when the app's program was, in milliseconds. */
  commitAt: number;
  builtAt: number;
  version: string;
  /** What the app and the program in it say. */
  appSays: string;
  programSays: string;
  tag?: string | undefined;
}

/** Why this build is not to be released; empty when it may be. */
export function faults(build: Build): string[] {
  const { version, tag } = build;
  const other = (what: string, says: string) =>
    says === version ? [] : [`${what} says ${says}, and the version is ${version}`];
  return [
    ...(build.changes.trim() === ""
      ? []
      : [`the tree has changes that are in no commit:\n${build.changes.trimEnd()}`]),
    ...(build.builtAt < build.commitAt
      ? ["the app was built before the last commit: build it again (bun run package)"]
      : []),
    ...other("the app", build.appSays),
    ...other("the program in the app", build.programSays),
    ...(tag === undefined || tag === `v${version}`
      ? []
      : [`the tag is ${tag}, and this version's is v${version}`]),
  ];
}

/** The lines of `shasum -a 256` for every file in `dir`, in the order of their names. */
export function sums(dir: string): string {
  const line = (name: string) =>
    `${createHash("sha256")
      .update(readFileSync(join(dir, name)))
      .digest("hex")}  ${name}\n`;
  return readdirSync(dir).sort().map(line).join("");
}

/** The part of the changelog under the title of `version`; throws when there is none. */
export function notes(changelog: string, version: string): string {
  const part = changelog.split(/^## /m).find((p) => p.split("\n", 1)[0]?.split(" ")[0] === version);
  const text = part?.slice(part.indexOf("\n")).trim();
  if (!text) throw new Error(`CHANGELOG.md says nothing of ${version}`);
  // GitHub keeps every line break of a release's notes; a changelog's lines are only wrapped.
  return `${text.replace(/([^\n])\n(?=[^\n#>|-])\s*/g, "$1 ")}\n`;
}

const run = (program: string, args: string[], cwd = ROOT) =>
  execFileSync(program, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

/** The hash of an app's signature, which covers every file in it; throws when one was changed. */
function signature(app: string): string {
  run("codesign", ["--verify", "--deep", "--strict", app]);
  // codesign writes it to stderr.
  const { stderr } = spawnSync("codesign", ["-dvvv", app], { encoding: "utf8" });
  const hash = /^CDHash=([0-9a-f]{40})$/m.exec(stderr)?.[1];
  if (!hash) throw new Error(`${app} has no signature`);
  return hash;
}

/** Opens both downloads as their users do, and throws unless each holds the very app. */
function checkDownloads(dir: string, work: string, app: string): void {
  const wanted = signature(app);
  const named = (end: string) => join(dir, readdirSync(dir).find((n) => n.endsWith(end)) ?? end);
  const unzipped = join(work, "zip");
  run("ditto", ["-xk", named(".zip"), unzipped]);
  const same = (found: string, what: string) => {
    if (signature(found) !== wanted) throw new Error(`the ${what} holds another app`);
  };
  same(join(unzipped, APP), "zip");
  const mount = join(work, "dmg");
  mkdirSync(mount);
  const quiet = ["-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount];
  run("hdiutil", ["attach", named(".dmg"), ...quiet]);
  try {
    same(join(mount, APP), "DMG");
  } finally {
    run("hdiutil", ["detach", mount]);
  }
}

async function release(app: string, tag: string | undefined): Promise<string> {
  const program = join(app, PROGRAM);
  if (!existsSync(program)) {
    throw new Error(`no built app at ${app}: run bun run package in packages/desktop`);
  }
  const { VERSION } = (await import(join(ROOT, "packages/engine/src/client/index.ts"))) as {
    VERSION: string;
  };
  const plist = join(app, "Contents/Info.plist");
  const said = execFileSync(program, ["--version"], { cwd: "/", env: {}, encoding: "utf8" });
  const found = faults({
    changes: run("git", ["status", "--porcelain"]),
    commitAt: Number(run("git", ["log", "-1", "--format=%ct"])) * 1000,
    builtAt: statSync(program).mtimeMs,
    version: VERSION,
    appSays: run("plutil", ["-extract", "CFBundleShortVersionString", "raw", plist]).trim(),
    programSays: String((JSON.parse(said) as { version?: unknown }).version),
    tag,
  });
  if (found.length > 0) throw new Error(`nothing was made: ${found.join("; ")}`);
  const news = notes(readFileSync(join(ROOT, "CHANGELOG.md"), "utf8"), VERSION);

  const work = mkdtempSync(join(tmpdir(), "fv-release-"));
  const to = join(ROOT, "out/release", VERSION);
  const fresh = `${to}.new`;
  try {
    rmSync(fresh, { recursive: true, force: true });
    mkdirSync(fresh, { recursive: true });
    const built = join(work, "built");
    const prepackaged = ["--prepackaged", app, `-c.directories.output=${built}`];
    const builder = join(DESKTOP, "node_modules/.bin/electron-builder");
    run(builder, ["--mac", "zip", "dmg", "--arm64", ...prepackaged, "--publish", "never"], DESKTOP);
    for (const name of readdirSync(built).filter((n) => /\.(zip|dmg)$/.test(n))) {
      copyFileSync(join(built, name), join(fresh, name));
    }
    checkDownloads(fresh, work, app);
    copyFileSync(join(ROOT, "scripts/pack/install.sh"), join(fresh, "install.sh"));
    copyFileSync(join(ROOT, "NOTICES.md"), join(fresh, "NOTICES"));
    writeFileSync(join(fresh, "SHA256SUMS"), sums(fresh));
    rmSync(to, { recursive: true, force: true });
    renameSync(fresh, to);
    writeFileSync(join(ROOT, "out/release/notes.md"), news);
    return to;
  } finally {
    rmSync(fresh, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { tag: { type: "string" } },
  });
  const app = resolve(positionals[0] ?? join(DESKTOP, "out/mac-arm64", APP));
  try {
    const to = await release(app, values.tag);
    console.log(`${to}:\n${readFileSync(join(to, "SHA256SUMS"), "utf8").trimEnd()}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
