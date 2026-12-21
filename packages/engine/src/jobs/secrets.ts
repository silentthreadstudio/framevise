/**
 * The secrets a paid runner needs, read fresh for each job: the engine's environment first, then
 * `secrets.env` in the engine home, a file the owner creates (`NAME=value` lines, mode 0600). A
 * file other users can reach is refused. No message here ever carries a value or a line of the file.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { engineHome } from "../client/paths.ts";

export const SECRETS_FILE = "secrets.env";

export const ELEVENLABS_KEY = "ELEVENLABS_API_KEY";
export const ELEVENLABS_VOICE = "ELEVENLABS_VOICE_ID";

/** Every secret a runner reads: no process the engine starts for a job is given one (`childEnv`). */
export const SECRET_NAMES: readonly string[] = [ELEVENLABS_KEY, ELEVENLABS_VOICE];

export function secretsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(engineHome(env), SECRETS_FILE);
}

/** The values of `names`, in order; throws naming what to set for the first one missing. */
export function readSecrets(
  names: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const path = secretsPath(env);
  let file: Map<string, string> | undefined;
  return names.map((name) => {
    let value = env[name]?.trim();
    if (!value) {
      file ??= readFile(path);
      value = file.get(name);
    }
    if (!value) {
      throw new Error(
        `${name} is not set: set it in the engine's environment, or add a ${name}= line to ` +
          `${path} (chmod 600)`,
      );
    }
    // A space or control character would fail later, in an error that quotes the value.
    if (!/^[\x21-\x7e]+$/.test(value)) {
      throw new Error(`${name} holds a space or a character a key cannot hold: set it again`);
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
    const found = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (found) values.set(found[1] as string, (found[2] as string).replace(/^(["'])(.*)\1$/, "$2"));
  }
  return values;
}
