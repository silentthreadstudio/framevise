/**
 * `framevise mix [--beat <id>] [--format <id>]`: the engine mixes the sound of the film, or of one
 * beat; `assemble` then puts it on the picture. It answers within 45 s: `pending` (exit 0) means
 * run the same command again; `done` exits 0; `failed` and a refusal exit 4 with the reason.
 */
import { FormatId, Slug } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "[--beat <id>] [--format <id>] [--film <dir>] [--json]";

const mix: Command = {
  usage: USAGE,
  options: { beat: { type: "string" }, format: { type: "string" } },
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise mix ${USAGE}`);
    const beat = Slug.optional().safeParse(values.beat);
    if (!beat.success) throw new UsageError(`${quoted(String(values.beat))} is not a beat id`);
    const format = FormatId.optional().safeParse(values.format);
    if (!format.success) {
      throw new UsageError(`--format is one of ${FormatId.options.join(", ")}`);
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.mix({
      film,
      ...(beat.data === undefined ? {} : { beat: beat.data }),
      ...(format.data === undefined ? {} : { format: format.data }),
    });
    return { body, exit: body.status === "failed" ? EXIT.misses : EXIT.ok };
  },
};

export default mix;
