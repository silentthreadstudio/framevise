/**
 * What belongs to the app and lies outside of it, brought to the version that runs now: the command,
 * and the agents and skills in every place framevise is set up in. That is `framevise update` in each
 * of them, so a file he edited is kept as it is there.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { followCommand } from "../setup/command.ts";
import { run } from "../setup/folder.ts";
import { hisPaths, said } from "../setup/paths.ts";
import { askWays } from "../setup/ways.ts";

/** It asks the program of the chat its version, and writes small files. */
const PLACE_MS = 60_000;

/** The places that could not be brought along, as he would say them. */
export async function bringAlong(options: {
  /** The program in the app. */
  program: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  loginPath?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
}): Promise<string[]> {
  const { program, home = homedir(), env = process.env, loginPath } = options;
  followCommand(program, home);
  const { wide } = await hisPaths(env, home, loginPath);
  const theirs = { ...env, PATH: wide };
  const ways = await askWays([program], theirs, home);
  if (!ways) return ["~"];
  const places = [
    ...(ways.folder ? [{ at: ways.folder, words: ["--scope", "folder"] }] : []),
    ...ways.projects.map((at) => ({ at, words: ["--scope", "project", "--film", at] })),
    ...(ways.user.for.length > 0 ? [{ at: home, words: ["--scope", "user"] }] : []),
  ];
  const left: string[] = [];
  for (const { at, words } of places) {
    const { out, code } = await run(
      [program, "update", ...words, "--json"],
      theirs,
      home,
      PLACE_MS,
    );
    if (code === 0) continue;
    console.error(`framevise: ${join(at, ".fv")} was not updated: ${out.trim().slice(0, 500)}`);
    left.push(said(at, home));
  }
  return left;
}
