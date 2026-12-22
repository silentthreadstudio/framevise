/**
 * `framevise check [kind|all] [--format <id>]`: the engine's checks over the film folder. It asks
 * until the run is done, so it never exits 0 on a run that has not finished. It exits 4 when a
 * finding failed, else 0; a finding not judged is printed as such and fails nothing. While the run
 * waits behind another it says so once on stderr, and an engine lost mid-run is said to have
 * taken the check with it.
 */
import { EngineUnavailableError } from "@framevise/engine/client";
import { FormatId } from "@framevise/spec";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "[kind|all] [--format <id>] [--film <dir>] [--json]";

const check: Command = {
  usage: USAGE,
  options: { format: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [kind = "all", ...extra] = positionals;
    if (kind === "" || extra.length > 0) throw new UsageError(`framevise check ${USAGE}`);
    const format = FormatId.optional().safeParse(values.format);
    if (!format.success) {
      throw new UsageError(`--format is one of ${FormatId.options.join(", ")}`);
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const request = { film, kind, ...(format.data === undefined ? {} : { format: format.data }) };
    const ask = async (run?: string) => {
      try {
        return await engine.check(run === undefined ? request : { ...request, run });
      } catch (e) {
        if (!(e instanceof EngineUnavailableError)) throw e;
        throw new EngineUnavailableError(`${e.message}: run framevise check again`);
      }
    };
    let response = await ask();
    let told = false;
    while (response.status === "pending") {
      if (response.behind !== undefined && !told) {
        process.stderr.write(`waiting behind ${response.behind}\n`);
        told = true;
      }
      response = await ask(response.run);
    }
    const { status: _, ...body } = response;
    return { body, exit: body.failed > 0 ? EXIT.misses : EXIT.ok };
  },
};

export default check;
