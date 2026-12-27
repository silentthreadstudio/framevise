/**
 * `framevise hook listen`: what Claude Code starts in the background when the Director's turn is
 * over. It holds until the user writes a note to the team, prints it to stderr and exits 2, which
 * wakes the conversation (`asyncRewake`). It ends quietly when the turn goes on, when the
 * conversation leads no film, and with Claude Code itself; a run for one answer has nobody at rest.
 */
import { writeSync } from "node:fs";
import { type EngineClient, EngineUnavailableError } from "@framevise/engine/client";
import { linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { endsWithItsTurn, hostProcess, lives } from "./host-process.ts";

/** The exit code with which a background hook wakes Claude Code. */
const WAKE = 2;
/** How often it looks whether Claude Code lives, and for an engine that went away. */
const LOOK_MS = 1_000;

const QUIET = { body: {}, text: [] as string[] };

export function listen(readInput: () => Promise<unknown>): Command {
  return {
    usage: "< <Claude Code's Stop event, as JSON>",
    run: async () => {
      const input = (await readInput().catch(() => undefined)) as
        | Record<string, unknown>
        | undefined;
      const session = input?.session_id;
      if (typeof session !== "string" || session === "" || input?.agent_id) return QUIET;
      const pid = hostProcess();
      // Without it nobody could tell when to stop listening.
      if (pid === undefined || endsWithItsTurn(pid)) return QUIET;
      const look = setInterval(() => {
        if (!lives(pid)) process.exit(0);
      }, LOOK_MS);
      try {
        let heard = false;
        for (;;) {
          let engine: EngineClient;
          try {
            engine = await linkEngine(false);
            const answer = await engine.hostListen({ session, pid });
            heard = true;
            if (answer.status === "pending") continue;
            if (answer.status === "over" || !lives(pid)) return QUIET;
            writeSync(2, `${answer.say}\n`);
            await engine.host({
              ...{ kind: "handed", session, who: "main", cwd: process.cwd() },
              notes: answer.notes,
            });
            return { ...QUIET, exit: WAKE };
          } catch (e) {
            // An engine that is started again finds its listener back; with none there is no film.
            if (!(e instanceof EngineUnavailableError) || !heard) return QUIET;
            await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
          }
        }
      } finally {
        clearInterval(look);
      }
    },
  };
}
