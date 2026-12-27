/** `framevise picture <page> <out.png> <second ...>`: a second of a page, or a strip of several. */
import { STRIP_MAX } from "@framevise/spec";
import type { Command } from "../../main.ts";
import { make, secondIn } from "../../making/index.ts";
import { UsageError } from "../../output/index.ts";

const USAGE = "<page> <out.png> <second> [second ...] [--film <dir>] [--json]";

const picture: Command = {
  usage: USAGE,
  run: async ({ positionals, values }) => {
    const [page, out, ...words] = positionals;
    if (page === undefined || out === undefined || words.length === 0) {
      throw new UsageError(`framevise picture ${USAGE}`);
    }
    if (words.length > STRIP_MAX) {
      throw new UsageError(
        `${words.length} seconds are too many for one strip: name ${STRIP_MAX} at most`,
      );
    }
    const seconds = words.map(secondIn);
    return make(page, values, (engine, place) =>
      engine.makePicture({ ...place, page, out, seconds }),
    );
  },
};

export default picture;
