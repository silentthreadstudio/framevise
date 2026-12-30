/**
 * `framevise update` (plan § 5.5, D30): brings every installed host up to this
 * release with the saved answers. An unedited file is replaced; an edited one is kept, its new
 * version goes to `.fv/pending/<path>` and the owner is asked (with `--json` or no terminal, the
 * pending files are listed and the edits stay). A removed asset is deleted only if unedited. When
 * another `fv` appeared on the PATH, our `fv` link is taken out and the files call `framevise`. A
 * folder with the earlier agents and skills gets those of the six steps; `--scope user` is refused.
 */
import { engineHome } from "@framevise/engine/client";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";
import { noteFolder } from "../install/folders.ts";
import { context, folderOnly, refusing } from "../install/index.ts";
import { update } from "../install/run.ts";

const USAGE = "[--film <dir>] [--json]";

const updateCommand: Command = {
  usage: USAGE,
  options: { scope: { type: "string" } },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise update ${USAGE}`);
      const scope = folderOnly(values.scope);
      const ctx = context(values);
      const body = await update(ctx, scope);
      noteFolder(engineHome(), ctx.project);
      return { body };
    }),
};

export default updateCommand;
