/**
 * `framevise render <beat|all|styleframes|sketches/<idea>> [--format <id>]`: renders through the
 * engine's scheduler.
 * It answers within 45 s: `pending` (exit 0) means run the same command again, which waits on the
 * same render; `done` exits 0 and `failed` exits 4 with the misses.
 */
import { FormatId, RenderRequest } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "<beat|all|styleframes|sketches/<idea>> [--format <id>] [--film <dir>] [--json]";

const render: Command = {
  usage: USAGE,
  options: { format: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [target, ...extra] = positionals;
    if (target === undefined || extra.length > 0) {
      throw new UsageError(`framevise render ${USAGE}`);
    }
    if (!RenderRequest.shape.target.safeParse(target).success) {
      throw new UsageError(
        `${quoted(target)} is not a beat id, all, styleframes or sketches/<idea>`,
      );
    }
    const format = FormatId.optional().safeParse(values.format);
    if (!format.success) {
      throw new UsageError(`--format is one of ${FormatId.options.join(", ")}`);
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.render({
      film,
      target,
      ...(format.data === undefined ? {} : { format: format.data }),
    });
    return { body, exit: body.status === "failed" ? EXIT.misses : EXIT.ok };
  },
};

export default render;
