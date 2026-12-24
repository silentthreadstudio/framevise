/**
 * The secrets a paid runner needs, read fresh for each job: the engine's environment first, then
 * `secrets.env` in the engine home, a file the owner creates (`NAME=value` lines, `export ` allowed
 * before the name, mode 0600). An engine the client starts has no secret in its environment
 * (`client/autostart.ts`), so only one started by hand reads them there, and never one a `.env` in
 * its starting folder names (`dropDotenv`, run by `main.ts`). A file other users can reach is
 * refused. No message here ever carries a value or a line of the file.
 *
 * In a test run, the owner's own are refused before anything of them is read: an engine home that
 * is not a `FRAMEVISE_HOME` of the test's own, and a key that the test's process itself was given.
 * A test run is known by what `bun test` and `node --test` set, or by the file run.
 */
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { SECRET_NAMES } from "../client/autostart.ts";
import { DEFAULT_HOME, engineHome } from "../client/paths.ts";

export { ELEVENLABS_KEY, ELEVENLABS_VOICE, SECRET_NAMES } from "../client/autostart.ts";

export const SECRETS_FILE = "secrets.env";

export function secretsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(engineHome(env), SECRETS_FILE);
}

/** What makes this process a test run, in words for whoever it stops; undefined when none. */
function testMark(): string | undefined {
  if (process.env.NODE_ENV === "test") return "NODE_ENV is test";
  if (process.env.NODE_TEST_CONTEXT !== undefined) return "NODE_TEST_CONTEXT is set";
  if (/\.test\.[cm]?[jt]s$/.test(process.argv[1] ?? "")) return "the file run is a test file";
  return undefined;
}

/** Throws in a test run that would take the owner's home or a key of the environment it runs in. */
function refuseOwners(names: readonly string[], env: NodeJS.ProcessEnv): void {
  const mark = testMark();
  if (mark === undefined) return;
  const taken = `(taken for a test because ${mark}; if it is none, run it without that)`;
  const home = env.FRAMEVISE_HOME;
  // By name alone, in either case: the real folder is not so much as looked at.
  if (!home || resolve(home).toLowerCase() === DEFAULT_HOME.toLowerCase()) {
    throw new Error(
      `a test may not use the owner's own framevise home ${taken}: set FRAMEVISE_HOME to a ` +
        "temporary folder in the env you pass; nothing was read",
    );
  }
  if (names.some((name) => env[name] && env[name] === process.env[name])) {
    throw new Error(
      `a test may not use a provider key of the environment it runs in ${taken}: pass a fake ` +
        "one; nothing was sent",
    );
  }
}

/** The values of `names`, in order; throws naming what to set for every one missing. */
export function readSecrets(
  names: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  // A secret left out of the list would be handed to the engine and its jobs.
  const unlisted = names.find((name) => !SECRET_NAMES.includes(name));
  if (unlisted) throw new Error(`${unlisted} is not in SECRET_NAMES: add it there`);
  refuseOwners(names, env);
  const path = secretsPath(env);
  let file: Map<string, string> | undefined;
  const found = names.map((name) => {
    const value = env[name]?.trim();
    if (value) return value;
    file ??= readFile(path);
    return file.get(name) ?? "";
  });
  const missing = names.filter((_, i) => !found[i]);
  const [first, ...rest] = missing;
  if (first) {
    const others = rest.length ? `, nor is ${rest.join(", ")}` : "";
    const lines = missing.map((name) => `a ${name}= line`).join(" and ");
    throw new Error(
      `${first} is not set${others}: add ${lines} to ${path} (chmod 600). A key exported in ` +
        "the shell does not reach an engine that framevise starts for you",
    );
  }
  return found.map((value, i) => {
    const name = names[i] as string;
    // A space or control character would fail later, in an error that quotes the value; a quote,
    // `;`, `#`, or a `,` or `\` at the end is left over from a pasted line and would be sent as
    // part of the key.
    if (!/^[\x21-\x7e]+$/.test(value) || /["'`;#]|[,\\]$/.test(value)) {
      const where = env[name]?.trim() ? "the engine's environment" : path;
      throw new Error(
        `${name} in ${where} holds a space, a quote, ";", "#" or another character a key cannot ` +
          "hold: set it again, with no comment after the value",
      );
    }
    return value;
  });
}

/** The file's `NAME=value` lines; empty when there is no file. */
function readFile(path: string): Map<string, string> {
  const values = new Map<string, string>();
  let text: string;
  try {
    if ((statSync(path).mode & 0o077) !== 0) {
      throw new Error(`${path} can be reached by other users: run chmod 600 on it`);
    }
    text = readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return values;
    throw e;
  }
  for (const line of text.split("\n")) {
    const found = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (found) values.set(found[1] as string, (found[2] as string).replace(/^(["'])(.*)\1$/, "$2"));
  }
  return values;
}
