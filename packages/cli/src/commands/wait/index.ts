/**
 * `framevise wait`: ends when the user has answered the step last shown, and prints the answer, the
 * pick and every note in the user's words. It has no limit of its own: a host runs it in the
 * background and hears of its end.
 */
import { EngineUnavailableError } from "@framevise/engine/client";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

const USAGE = "[--film <dir>] [--json]";

const wait: Command = {
  usage: USAGE,
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise wait ${USAGE}`);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    /** Whether the engine was away at the last call: it is asked once more, not for ever. */
    let away = false;
    for (;;) {
      try {
        const body = await engine.stepWait({ film });
        away = false;
        if (body.status === "pending") continue;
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
