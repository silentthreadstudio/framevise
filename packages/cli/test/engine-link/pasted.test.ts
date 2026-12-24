/**
 * What a person copies from the terminal runs as printed, in bash and in zsh: the PATH command of
 * `install` and the `--film` flags of a folder that holds films. The text is taken from what the
 * binary prints without `--json`, never from the returned object.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { writeRegistry } from "@framevise/engine/client";
import { pathFix } from "../../src/commands/install/host.ts";
import { framevise, toy, withRig } from "../core/helpers.ts";
import { script } from "../install/helpers.ts";
import { test } from "../spawning.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");
const SHELLS = ["/bin/bash", "/bin/zsh"].filter((shell) => existsSync(shell));
const BUN = process.versions.bun
  ? dirname(process.execPath)
  : ((process.env.PATH ?? "")
      .split(delimiter)
      .find((dir) => dir !== "" && existsSync(join(dir, "bun"))) ?? "");

/** The lines a person is given to copy: the indented ones on stderr. */
const copyable = (stderr: string) =>
  stderr
    .split("\n")
    .filter((line) => line.startsWith("  "))
    .map((line) => line.trim());

/** Runs `lines` in `shell`, then looks for `ls` and `framevise` on the PATH they leave. */
function paste(shell: string, lines: string, env: NodeJS.ProcessEnv): void {
  const check = `${lines}\ncommand -v ls && command -v framevise`;
  execFileSync(shell, ["-c", check], { env, stdio: "pipe" });
}

test("the PATH command install prints runs as printed, from folders with odd names", () => {
  const root = mkdtempSync(join(tmpdir(), "fv-paste-"));
  try {
    const home = join(root, `h o'me "x" $y`);
    const fake = join(root, "fake");
    for (const dir of [home, fake, join(root, "project")]) mkdirSync(dir);
    script(join(fake, "claude"), 'echo "2.1.353"');
    const env = { HOME: home, PATH: [fake, BUN, "/usr/bin", "/bin"].join(delimiter) };
    const stderr = execFileSync(
      "/bin/sh",
      ["-c", '"$0" "$1" install --host claude 2>&1 >/dev/null', process.execPath, MAIN],
      { cwd: join(root, "project"), env, encoding: "utf8" },
    );
    const lines = copyable(stderr);
    assert.equal(lines.length, 1, stderr);
    for (const shell of SHELLS) paste(shell, lines[0] as string, env);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the PATH command links a checkout in a folder with quotes and an apostrophe", () => {
  const root = mkdtempSync(join(tmpdir(), "fv-paste-"));
  try {
    const home = join(root, "home");
    const source = join(root, `my "own" o'checkout`);
    const cli = join(source, "packages", "cli");
    mkdirSync(cli, { recursive: true });
    mkdirSync(home);
    writeFileSync(
      join(cli, "package.json"),
      JSON.stringify({ name: "stand-in", version: "1.0.0", bin: { framevise: "./main.sh" } }),
    );
    script(join(cli, "main.sh"), "exit 0");
    const env = { HOME: home, PATH: [BUN, "/usr/bin", "/bin"].join(delimiter) };
    const line = pathFix(env, home, source) ?? "";
    for (const shell of SHELLS) paste(shell, line, env);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const NAMES = ["a film", `say "hi"`, "o'neil", "$(touch INJECTED)", "-draft", "back\\slash"];

test("every --film flag printed for a folder of films runs as printed", () =>
  withRig(async ({ root, home }) => {
    const films = join(root, "odd");
    const registered = NAMES.slice(0, 5).map((name, i) => {
      const dir = join(films, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "film.json"), JSON.stringify({ id: `film-${i}` }));
      return { dir, definition: toy() };
    });
    writeRegistry(registered, home);

    const said = await framevise(["status"], films, home);
    assert.equal(said.code, 2, said.stdout);
    assert.ok(!said.stdout.includes("--film"), said.stdout);
    const flags = copyable(said.stderr);
    assert.equal(flags.length, 5, said.stderr);

    const env = { ...process.env, FRAMEVISE_HOME: home };
    for (const shell of SHELLS) {
      for (const flag of flags) {
        const line = `"$0" "$1" status --json ${flag}`;
        execFileSync(shell, ["-c", line, process.execPath, MAIN], { cwd: films, env });
      }
    }
    assert.ok(!existsSync(join(films, "INJECTED")));
  }));

test("with --json the flags are in the one object and nothing else is printed", () =>
  withRig(async ({ root, home }) => {
    const said = await framevise(["status", "--json"], join(root, "films"), home);
    assert.equal(said.stderr, "");
    assert.match((said.json as { message: string }).message, /pass --film=toy$/);
  }));
