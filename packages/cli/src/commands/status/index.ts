/** `framevise status`: the stage, the gates, jobs and notes, and what waits on the owner. */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const status: Command = {
  usage: "[--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError("framevise status [--film <dir>] [--json]");
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    return { body: await engine.status({ film }) };
  },
};

export default status;
