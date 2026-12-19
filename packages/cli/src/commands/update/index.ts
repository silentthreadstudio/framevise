/**
 * `framevise update [--scope user]` (plan § 5.5, D30): brings every installed host up to this
 * release with the saved answers. An unedited file is replaced; an edited one is kept, its new
 * version goes to `.fv/pending/<path>` and the owner is asked (with `--json` or no terminal, the
 * pending files are listed and the edits stay). A removed asset is deleted only if unedited. When
 * another `fv` appeared on the PATH, our `fv` link is taken out and the files call `framevise`.
 */
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";
import { context, parseScope, refusing } from "../install/index.ts";
import { update } from "../install/run.ts";

const USAGE = "[--scope project|user] [--film <dir>] [--json]";

const updateCommand: Command = {
  usage: USAGE,
  options: { scope: { type: "string" } },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise update ${USAGE}`);
      const scope = parseScope(values.scope);
      return { body: await update(context(values), scope) };
    }),
};

export default updateCommand;
