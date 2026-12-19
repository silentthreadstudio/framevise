/** `framevise submit <step>`: checks the step's outputs; misses exit 4 with the list. */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const submit: Command = {
  usage: "<step> [--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    const [step, ...extra] = positionals;
    if (step === undefined || extra.length > 0) {
      throw new UsageError("framevise submit <step> [--film <dir>] [--json]");
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.submit({ film, step });
    return { body, exit: body.ok ? EXIT.ok : EXIT.misses };
  },
};

export default submit;
