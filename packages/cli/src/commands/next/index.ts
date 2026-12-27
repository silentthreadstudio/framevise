/**
 * `framevise next [--role <agent>]`: the step to do now. Of a new film it says in plain lines which
 * step is open, who may work and what is closed; of an earlier one it is null once all are done.
 */
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const next: Command = {
  usage: "[--role <agent>] [--film <dir>] [--json]",
  options: { role: { type: "string" } },
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) {
      throw new UsageError("framevise next [--role <agent>] [--film <dir>] [--json]");
    }
    const role = values.role as string | undefined;
    const { engine, film } = await linkFilm(values.film as string | undefined);
    const body = await engine.next({ film, ...(role === undefined ? {} : { role }) });
    return { body, ...(body && "lines" in body ? { text: body.lines } : {}) };
  },
};

export default next;
