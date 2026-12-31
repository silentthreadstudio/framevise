/**
 * `framevise update` (plan § 5.5, D30): brings every installed host up to this
 * release with the saved answers. An unedited file is replaced; an edited one is kept, its new
 * version goes to `.fv/pending/<path>` and the owner is asked (with `--json` or no terminal, the
 * pending files are listed and the edits stay). A removed asset is deleted only if unedited. When
 * another `fv` appeared on the PATH, our `fv` link is taken out and the files call `framevise`. A
 * folder with the earlier agents and skills gets those of the six steps. `--scope` says which of the
 * three ways of `install` is meant; without it, this folder.
 */
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";
import { keepPlace, placed, refusing } from "../install/index.ts";
import { update } from "../install/run.ts";

const USAGE = "[--scope folder|project|user] [--film <dir>] [--json]";

const updateCommand: Command = {
  usage: USAGE,
  options: { scope: { type: "string" } },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise update ${USAGE}`);
      const place = placed(values);
      const body = await update(place.ctx, place.scope);
      keepPlace(place);
      return { body: { ...body, scope: place.way } };
    }),
};

export default updateCommand;
