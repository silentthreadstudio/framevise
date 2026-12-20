/**
 * `framevise submit <step>`: checks the step's outputs; misses exit 4 with the list. Each repeated
 * `--option <id>=<line>` offers the owner one choice at the stage's gate, which `gate decide
 * --pick <id>` names; the engine refuses options on a stage with no gate and a repeated id.
 */
import type { GateOption } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "<step> [--option <id>=<line>]… [--film <dir>] [--json]";

/** `<id>=<line>`, split at the first `=`; the engine checks the id and the line. */
function option(raw: string): GateOption {
  const at = raw.indexOf("=");
  if (at === -1) throw new UsageError(`--option takes <id>=<line>, not ${quoted(raw)}`);
  return { id: raw.slice(0, at), line: raw.slice(at + 1) };
}

const submit: Command = {
  usage: USAGE,
  options: { option: { type: "string", multiple: true } },
  run: async ({ positionals, values }) => {
    const [step, ...extra] = positionals;
    if (step === undefined || extra.length > 0) {
      throw new UsageError(`framevise submit ${USAGE}`);
    }
    const options = (values.option as string[] | undefined)?.map(option);
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.submit({ film, step, ...(options === undefined ? {} : { options }) });
    return { body, exit: body.ok ? EXIT.ok : EXIT.misses };
  },
};

export default submit;
