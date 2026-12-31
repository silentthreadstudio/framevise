/**
 * `framevise suggest <tool> --why "<one sentence>"`: puts a tool that is missing here in front of the
 * user in the app, with a button to install it. It installs nothing.
 */
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

const USAGE = "<tool> --why '<one sentence: what it is for in this film>' [--film <dir>] [--json]";

const suggest: Command = {
  usage: USAGE,
  options: { why: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [tool, ...extra] = positionals;
    const why = values.why as string | undefined;
    if (!tool || !why?.trim() || extra.length > 0) {
      throw new UsageError(`framevise suggest ${USAGE}`);
    }
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const body = await engine.suggest({ film, tool, why });
      return { body, text: body.lines };
    } catch (e) {
      return told(e);
    }
  },
};

export default suggest;
