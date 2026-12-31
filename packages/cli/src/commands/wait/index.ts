/**
 * `framevise wait`: ends when the user has answered the step last shown, and prints the answer, the
 * pick and every note in the user's words; or when they wrote a message about it, which it prints; or when a tool the
 * Director suggested is ready, failed or was refused. It has no limit of its own: a host runs it in the
 * background and hears of its end. With `--notes` it ends with what the user wrote to the team while
 * it works, for a host that does not bring that by itself.
 */
import { EngineUnavailableError } from "@framevise/engine/client";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

const USAGE = "[--notes] [--film <dir>] [--json]";

const AGAIN = "Now run framevise wait --notes in the background again.";
const GO_ON =
  "Answer first. Then run framevise wait in the background again: the step still waits for its yes.";

const wait: Command = {
  usage: USAGE,
  options: { notes: { type: "boolean" } },
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise wait ${USAGE}`);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    /** Whether the engine was away at the last call: it is asked once more, not for ever. */
    let away = false;
    for (;;) {
      try {
        const body = await engine.stepWait({ film, ...(values.notes ? { notes: true } : {}) });
        away = false;
        if (body.status === "pending") continue;
        if (body.status === "notes") {
          const then = values.notes ? AGAIN : GO_ON;
          return { body, text: body.tool && !values.notes ? [body.say] : [body.say, then] };
        }
        const { answer } = body;
        return { body: answer, text: [...answer.lines, "Now run framevise next."] };
      } catch (e) {
        if (!(e instanceof EngineUnavailableError) || away) return told(e);
        away = true;
        await linkFilm(film);
      }
    }
  },
};

export default wait;
