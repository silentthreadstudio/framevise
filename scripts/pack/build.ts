/**
 * `bun run pack [folder]` makes the folder that is shipped, `out/framevise` unless another is named:
 *
 *   bin/framevise    the command and the engine as one program, for this kind of computer
 *   bin/framevise-words   finds the words in a film, on a Mac
 *   bin/framevise-swap    puts a new version of the app in the place of the old one, on a Mac
 *   steps/           the agents and skills that `framevise install` writes
 *   workers/audio/   the audio tools
 *   LICENSE, NOTICES
 *
 * It runs without a checkout, Bun or Node. The program finds the other files beside its `bin/`, so
 * the folder may lie anywhere as long as it stays together.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildSwap } from "./swap.ts";
import { buildWords } from "./words.ts";

const ROOT = resolve(import.meta.dirname, "../..");

/** Loaded by its path: this folder's TypeScript project takes no other package's sources. */
const { COMPILE_FLAGS } = (await import(join(ROOT, "packages/engine/src/client/index.ts"))) as {
  COMPILE_FLAGS: readonly string[];
};

/** Where each file of the checkout goes, except the program. */
function shipped(): [from: string, to: string][] {
  // Git's own list: the audio tools' folder also holds the packages this computer installed.
  const listed = execFileSync("git", ["ls-files", "-z", "steps", "workers/audio"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const files = listed.split("\0").filter(Boolean);
  return [
    ...files.map((path): [string, string] => [path, path]),
    ["LICENSE", "LICENSE"],
    ["NOTICES.md", "NOTICES"],
  ];
}

/** Every file below `dir`, by its path from there. */
const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((path) =>
    statSync(join(dir, path)).isFile(),
  );

/** Makes the folder anew at `to` and returns the program in it. */
function pack(to: string): string {
  // It clears `steps` and `workers`, which a checkout has too.
  if (existsSync(to) && readdirSync(to).length > 0 && !existsSync(join(to, "bin", "framevise"))) {
    throw new Error(`${to} holds something else: name a new folder`);
  }
  for (const name of ["bin", "steps", "workers", "LICENSE", "NOTICES"]) {
    rmSync(join(to, name), { recursive: true, force: true });
  }
  for (const [from, path] of shipped()) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    copyFileSync(join(ROOT, from), join(to, path));
  }
  const program = join(to, "bin", "framevise");
  // From the checkout and by a relative path: otherwise Bun writes whole paths of this computer
  // into the program.
  const build = ["build", "--compile", ...COMPILE_FLAGS, "scripts/pack/main.ts"];
  execFileSync(process.execPath, [...build, "--outfile", program], { cwd: ROOT, stdio: "pipe" });
  buildWords(to);
  buildSwap(to);
  const telling = filesIn(to).filter((path) => readFileSync(join(to, path)).includes(ROOT));
  if (telling.length > 0) {
    throw new Error(`these files name this computer's folders: ${telling.join(", ")}`);
  }
  return program;
}

const to = resolve(process.argv[2] ?? join(ROOT, "out", "framevise"));
const megabytes = Math.round(statSync(pack(to)).size / 1e6);
console.log(`${to}: the program has ${megabytes} MB`);
