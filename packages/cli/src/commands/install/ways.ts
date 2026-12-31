/**
 * `framevise install --ways`: the three ways to have framevise, where each of them is, and for which
 * program it is set up there. It writes nothing and starts nothing; the app offers the ways from it.
 */
import { existsSync } from "node:fs";
import type { Host } from "@framevise/spec";
import { chosen, notedFolders, ownFolder, ownSetUp, setUpFor } from "./folders.ts";
import { NAMES, programOf } from "./host.ts";
import { type Context, inEveryChat } from "./run.ts";
import { layout, real } from "./scope.ts";

const HOSTS: readonly Host[] = ["claude", "opencode"];

export function ways(ctx: Context, engine: string) {
  const { home, env, project, source } = ctx;
  const own = ownFolder(engine, home);
  const user = layout("user", project, home, env);
  const others = [...new Set([...notedFolders(engine), project].map(real))]
    .filter((dir) => dir !== real(own) && existsSync(dir))
    .map((dir) => ({ dir, hosts: setUpFor(dir) }))
    .filter(({ hosts }) => hosts.length > 0);
  return {
    ok: true,
    programs: HOSTS.map((host) => ({
      ...{ host, name: NAMES[host] },
      installed: programOf(host, env, home) !== undefined,
    })),
    ways: [
      {
        scope: "folder",
        about: "a folder of its own, for videos and nothing else",
        dir: own,
        hosts: ownSetUp(engine, home) === undefined ? [] : setUpFor(own),
      },
      {
        scope: "project",
        about: "one project: the Director answers in it, and its videos are made there",
        dir: project,
        hosts: real(project) === real(own) ? [] : setUpFor(project),
        set_up: others,
      },
      {
        scope: "user",
        about: "all your projects: you call the Director where you want him",
        hosts: setUpFor(home, "user"),
        dirs: Object.fromEntries(HOSTS.map((host) => [host, user.root(host)])),
        says: Object.fromEntries(HOSTS.map((host) => [host, inEveryChat(host, source)])),
      },
    ],
    opens: chosen(engine).with ?? null,
  };
}
