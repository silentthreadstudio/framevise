/**
 * `framevise import <path> [--film <dir>]`: the engine imports the lab folder at `<path>` into a
 * new film folder (`--film`, by default `./<name of the lab folder>`), registers it and journals
 * the lab's approvals. The answer lists the gates and the warnings to read, such as animation
 * that selects by visible text. The lab is only read.
 */
import { basename, resolve } from "node:path";
import { linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const importCommand: Command = {
  usage: "<path> [--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    const [path, ...extra] = positionals;
    if (path === undefined || extra.length > 0) {
      throw new UsageError("framevise import <path> [--film <dir>] [--json]");
    }
    const film = values.film as string | undefined;
    if (film === "") throw new UsageError("--film needs a folder: pass --film <dir>");
    const from = resolve(path);
    const to = resolve(film ?? basename(from));
    const engine = await linkEngine();
    return { body: await engine.import({ from, to }) };
  },
};

export default importCommand;
