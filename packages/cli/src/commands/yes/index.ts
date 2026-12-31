/**
 * `framevise yes <step> "<words>" [--pick <id>] [--brought [--size <size>]]`: writes down the user's yes from the
 * chat. The engine takes only words that they wrote after the step was shown.
 */
import { FilmSize } from "@framevise/spec";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";
import { stepOf } from "../show/index.ts";

const USAGE =
  "<step> '<their exact words>' [--pick <id>] [--brought [--size small|showpiece]] [--film <dir>] [--json]";

const yes: Command = {
  usage: USAGE,
  options: { pick: { type: "string" }, brought: { type: "boolean" }, size: { type: "string" } },
  quotes: true,
  run: async ({ positionals, values }) => {
    const [word, words, ...extra] = positionals;
    const usage = `framevise yes ${USAGE}`;
    const step = stepOf(word, usage);
    if (!words?.trim() || extra.length > 0) throw new UsageError(usage);
    const size = FilmSize.optional().safeParse(values.size);
    if (!size.success) throw new UsageError(usage);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const body = await engine.stepYes({
        film,
        step,
        words,
        ...(values.pick === undefined ? {} : { pick: values.pick as string }),
        ...(values.brought === true ? { brought: true } : {}),
        ...(size.data ? { size: size.data } : {}),
      });
      return { body, text: ["Written down.", ...body.answer.lines, "", ...body.now.lines] };
    } catch (e) {
      return told(e);
    }
  },
};

export default yes;
