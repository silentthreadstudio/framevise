/**
 * `framevise answer [<note>] "<words>" [--ideas <file>] [--now]`: what the Director says to the user
 * in the app, to a message of theirs or on its own. It shows no step and asks for no yes.
 */
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

const USAGE = "[<note>] '<your words>' [--ideas <file>] [--now] [--film <dir>] [--json]";

/** The id of a note, which is no word of an answer. */
const NOTE = /^[nw]-[0-9a-z]+$/;

const answer: Command = {
  usage: USAGE,
  options: { ideas: { type: "string" }, now: { type: "boolean" } },
  quotes: true,
  run: async ({ positionals, values }) => {
    const [first = "", second, ...extra] = positionals;
    const [note, words] = second === undefined ? [undefined, first] : [first, second];
    if (!words.trim() || NOTE.test(words) || extra.length > 0) {
      throw new UsageError(`framevise answer ${USAGE}`);
    }
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const body = await engine.stepAnswer({
        ...{ film, words },
        ...(note === undefined ? {} : { note }),
        ...(values.ideas === undefined ? {} : { ideas: values.ideas as string }),
        ...(values.now === true ? { now: true } : {}),
      });
      return { body, text: body.lines };
    } catch (e) {
      return told(e);
    }
  },
};

export default answer;
