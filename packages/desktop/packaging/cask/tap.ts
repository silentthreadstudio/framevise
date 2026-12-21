/**
 * The local Homebrew tap for the build in out/. Nothing is published: the tap lives only in this Mac's
 * Homebrew, and the cask points at the DMG on disk.
 *
 *   bun run cask write    create the tap if needed and write the cask for out/'s DMG
 *   bun run cask check    after `brew install --cask local/framevise/framevise`: the installed app's
 *                         bundle id, version and CDHash must match the build's (exit 1 otherwise)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundleInfo } from "../../scripts/measure/app.ts";
import { sha256File } from "../../scripts/measure/lib.ts";
import { CASK_TOKEN, cask, TAP } from "./cask.ts";
import { type AppIdentity, cdHashOf, differences } from "./check.ts";

const DESKTOP = resolve(import.meta.dirname, "../..");
const OUT = join(DESKTOP, "out");
const BUILT_APP = join(OUT, "mac-arm64/Framevise.app");
const INSTALLED_APP = "/Applications/Framevise.app";

const brew = (...args: string[]) =>
  execFileSync("brew", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

async function write() {
  const dmgs = readdirSync(OUT).filter((name) => name.endsWith(".dmg"));
  if (dmgs.length !== 1) throw new Error(`expected one DMG in ${OUT}, found ${dmgs.length}`);
  const dmg = join(OUT, dmgs[0] as string);
  const { version } = bundleInfo(BUILT_APP);

  const [user, repo] = TAP.split("/") as [string, string];
  // A plain folder under Taps is a tap; `brew tap-new` would also switch on Homebrew's developer mode.
  const tapDir = join(brew("--repository"), "Library/Taps", user, `homebrew-${repo}`);
  mkdirSync(join(tapDir, "Casks"), { recursive: true });
  const file = join(tapDir, "Casks", `${CASK_TOKEN}.rb`);
  writeFileSync(file, cask({ version, sha256: await sha256File(dmg), dmg }));
  console.log(`wrote ${file}\ninstall: brew install --cask ${TAP}/${CASK_TOKEN}`);
}

/** Bundle id, version and CDHash of an app. `codesign -d` prints what it displays on stderr. */
function identity(app: string): AppIdentity {
  const codesign = spawnSync("codesign", ["-dvvv", app], { encoding: "utf8" });
  if (codesign.status !== 0)
    throw new Error(`codesign -dvvv ${app} failed: ${codesign.stderr.trim()}`);
  return { ...bundleInfo(app), cdHash: cdHashOf(codesign.stderr) };
}

function check() {
  const built = identity(BUILT_APP);
  const installed = identity(INSTALLED_APP);
  const differ = differences(built, installed);
  console.log(`built     ${built.bundleId} ${built.version} CDHash ${built.cdHash}`);
  console.log(
    `installed ${installed.bundleId} ${installed.version} CDHash ${installed.cdHash} (${INSTALLED_APP})`,
  );
  console.log(differ.length === 0 ? "match" : `MISMATCH: ${differ.join(", ")}`);
  if (differ.length > 0) process.exit(1);
}

const command = process.argv[2];
if (command === "write") await write();
else if (command === "check") check();
else {
  console.error("usage: bun run cask write | check");
  process.exit(2);
}
