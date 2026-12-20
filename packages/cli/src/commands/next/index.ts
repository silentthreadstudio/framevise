/** `framevise next [--role <agent>]`: the step to do now, or null once every stage is done. */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const next: Command = {
  usage: "[--role <agent>] [--film <dir>] [--json]",
  options: { role: { type: "string" } },
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) {
      throw new UsageError("framevise next [--role <agent>] [--film <dir>] [--json]");
    }
    const film = findFilm(values.film as string | undefined);
    const role = values.role as string | undefined;
    const engine = await linkEngine();
    return { body: await engine.next({ film, ...(role === undefined ? {} : { role }) }) };
  },
};

export default next;
