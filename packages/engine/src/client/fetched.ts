/**
 * The programs of others that framevise fetched from their makers: one folder of the engine home
 * for each, so that nothing is written elsewhere on the computer and all of it can be deleted.
 */
import { delimiter, join } from "node:path";

/** What a system finds programs in when its environment says nothing of it. */
const PLAIN_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter);

/** Where the tool `id` lies once framevise has fetched it. */
export const toolFolder = (home: string, id: string): string => join(home, "tools", id);

/** The tools that other programs are started by name from. */
const ON_PATH = ["ffmpeg", "uv"];

/**
 * A copy of `env` whose PATH also finds the tools that framevise fetched into `home`. They come
 * last, so a tool the person already has is the one that runs. A folder need not be there yet.
 */
export function withTools(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const had = (env.PATH || PLAIN_PATH).split(delimiter);
  const own = ON_PATH.map((id) => toolFolder(home, id));
  const path = [...had.filter((dir) => !own.includes(dir)), ...own];
  return { ...env, PATH: path.join(delimiter) };
}
