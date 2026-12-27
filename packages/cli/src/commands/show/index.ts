/** `framevise show <step>`: checks `show/<step>.json`, copies what it names and shows it. */
import { StepId } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

/** The step a command names. */
export function stepOf(word: string | undefined, usage: string): StepId {
  if (word === undefined) throw new UsageError(usage);
  const step = StepId.safeParse(word);
  if (step.success) return step.data;
  throw new UsageError(`${quoted(word)} is no step: write ${StepId.options.join(", ")}`);
}

const USAGE = "<step> [--film <dir>] [--json]";

const show: Command = {
  usage: USAGE,
  run: async ({ positionals, values }) => {
    const [word, ...extra] = positionals;
    const step = stepOf(extra.length > 0 ? undefined : word, `framevise show ${USAGE}`);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const body = await engine.stepShow({ film, step });
      return { body, text: [...body.lines, ...body.notes] };
    } catch (e) {
      return told(e);
    }
  },
};

export default show;
