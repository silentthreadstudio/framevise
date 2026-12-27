/**
 * `framevise change <step> "<words>"`: writes down from the chat that the user wants the step
 * changed. The makers may then work on it again.
 */
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";
import { stepOf } from "../show/index.ts";

const USAGE = "<step> '<their exact words>' [--film <dir>] [--json]";

const change: Command = {
  usage: USAGE,
  quotes: true,
  run: async ({ positionals, values }) => {
    const [word, words, ...extra] = positionals;
    const usage = `framevise change ${USAGE}`;
    const step = stepOf(word, usage);
    if (!words?.trim() || extra.length > 0) throw new UsageError(usage);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const body = await engine.stepChange({ film, step, words });
      return { body, text: ["Written down.", ...body.now.lines] };
    } catch (e) {
      return told(e);
    }
  },
};

export default change;
