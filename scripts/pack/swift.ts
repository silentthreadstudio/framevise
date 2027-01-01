/** Builds the small programs that only a Mac can build and run, each from one file of Swift. */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
/** The oldest macOS they run on. */
const OLDEST = "13.0";

export function buildSwift(source: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  const target = `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx${OLDEST}`;
  // From the checkout and by a relative path, so that no folder of this computer is written into it.
  const argv = ["swiftc", "-O", "-target", target, "-o", to, source];
  execFileSync("xcrun", argv, { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
}
