/**
 * `framevise hook listen`: what Claude Code starts in the background when the Director's turn is
 * over. It holds until the user writes a note to the team, prints it to stderr and exits 2, which
 * wakes the conversation (`asyncRewake`). It ends quietly when the turn goes on, when the
 * conversation leads no film, and with Claude Code itself; a run for one answer has nobody at rest.
 *
 * OpenCode's plugin gives a `HostListenRequest` instead, reads the answer from stdout and tells
 * itself that the notes arrived.
 */
import { writeSync } from "node:fs";
import { type EngineClient, EngineUnavailableError } from "@framevise/engine/client";
import { HostListenRequest } from "@framevise/spec";
import { linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { endsWithItsTurn, hostProcess, lives } from "./host-process.ts";

/** The exit code with which a background hook wakes Claude Code. */
const WAKE = 2;
/** How often it looks whether Claude Code lives, and for an engine that went away. */
const LOOK_MS = 1_000;

const QUIET = { body: {}, text: [] as string[] };

/** Holds until there is something for the conversation; undefined when it is over, or its host is. */
async function heard(session: string, pid: number) {
  const look = setInterval(() => {
    if (!lives(pid)) process.exit(0);
  }, LOOK_MS);
  try {
    let linked = false;
    for (;;) {
      try {
        const engine: EngineClient = await linkEngine(false);
        const answer = await engine.hostListen({ session, pid });
        linked = true;
        if (answer.status === "pending") continue;
        return answer.status === "over" || !lives(pid) ? undefined : { engine, answer };
      } catch (e) {
        // An engine that is started again finds its listener back; with none there is no film.
        if (!(e instanceof EngineUnavailableError) || !linked) return undefined;
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      }
    }
  } finally {
    clearInterval(look);
  }
}

export function listen(readInput: () => Promise<unknown>): Command {
  return {
    usage: "< <Claude Code's Stop event, as JSON>",
    run: async () => {
      const input = await readInput().catch(() => undefined);
      const asked = HostListenRequest.safeParse(input).data;
      if (asked?.pid !== undefined) {
        const notes = await heard(asked.session, asked.pid);
        return notes ? { body: notes.answer } : QUIET;
      }
      const { session_id: session, agent_id: helper } = (input ?? {}) as Record<string, unknown>;
      if (typeof session !== "string" || session === "" || helper) return QUIET;
      const pid = hostProcess();
      // Without it nobody could tell when to stop listening.
      if (pid === undefined || endsWithItsTurn(pid)) return QUIET;
      const notes = await heard(session, pid);
      if (!notes) return QUIET;
      writeSync(2, `${notes.answer.say}\n`);
      try {
        await notes.engine.host({
          ...{ kind: "handed", session, who: "main", cwd: process.cwd() },
          notes: notes.answer.notes,
        });
      } catch {
        // The engine hands the notes over again.
      }
      return { ...QUIET, exit: WAKE };
    },
  };
}
