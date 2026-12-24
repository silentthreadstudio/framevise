/** `framevise status`: the stage, the gates, jobs and notes, and what waits on the owner. */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { failure, UsageError } from "../../output/index.ts";

/** What a person at a terminal reads instead of the refusal where there is no film to show. */
const NO_FILM = [
  "No film in this folder or above it.",
  "For a film you have, run this in its folder. For a new one, ask Claude Code or OpenCode,",
  "or run: framevise new <slug>",
];

const status: Command = {
  usage: "[--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError("framevise status [--film <dir>] [--json]");
    let film: string;
    try {
      film = findFilm(values.film as string | undefined);
    } catch (e) {
      // Only the refusal for a folder with no film at or under it; the others name what to pass.
      const none = e instanceof UsageError && e.message.includes(": start a film with ");
      if (!none) throw e;
      return { ...failure(e), said: { instead: true, lines: NO_FILM } };
    }
    const engine = await linkEngine();
    return { body: await engine.status({ film }) };
  },
};

export default status;
