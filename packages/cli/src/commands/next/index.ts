/** `framevise next [--role <agent>]`: the step to do now, or null once every stage is done. */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";

const next: Command = {
  usage: "[--role <agent>] [--film <dir>] [--json]",
  options: { role: { type: "string" } },
  run: async ({ values }) => {
    const film = findFilm(values.film as string | undefined);
    const role = values.role as string | undefined;
    const engine = await linkEngine();
    return { body: await engine.next({ film, ...(role === undefined ? {} : { role }) }) };
  },
};

export default next;
