/** Paths as he would say them, as he would type them, and what is on a PATH. */
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { loginShellPath } from "../room/login-path.ts";

/** What a new window of his terminal starts from, before his own settings. */
const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

/** The PATH his terminal has, and a wider one with the folders where the chats install themselves. */
export async function hisPaths(
  env: NodeJS.ProcessEnv,
  home: string,
  loginPath: (env: NodeJS.ProcessEnv) => Promise<string | undefined> = loginShellPath,
): Promise<{ terminal: string; wide: string }> {
  const terminal = (await loginPath({ ...env, PATH: BARE_PATH })) ?? BARE_PATH;
  const more = [".local/bin", ".claude/local", ".opencode/bin"].map((dir) => join(home, dir));
  const wide = [terminal, ...more, "/opt/homebrew/bin", "/usr/local/bin"].join(delimiter);
  return { terminal, wide };
}

/** `~/Framevise` for a folder in his home. */
export const said = (path: string, home: string): string =>
  path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;

const BARE = /^[\w@%+=:,./-]+$/;

/** The same for a shell: what a shell would read as more than a word is quoted, but for the `~/`. */
export function typed(path: string, home: string): string {
  const short = said(path, home);
  const [before, rest] = short.startsWith("~/") ? ["~/", short.slice(2)] : ["", short];
  return BARE.test(rest) ? before + rest : `${before}'${rest.replaceAll("'", "'\\''")}'`;
}

/** The first program `name` in the folders of `path`; a link to nothing is none. */
export function programIn(name: string, path: string): string | undefined {
  return path
    .split(delimiter)
    .filter(isAbsolute)
    .map((folder) => join(folder, name))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });
}
