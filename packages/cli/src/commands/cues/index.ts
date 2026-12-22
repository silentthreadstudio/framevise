/**
 * `framevise cues build`: the engine writes `cues.json`, every time the beats reference in film
 * seconds and frames, from the film's beats and sources. A cue that does not resolve exits 4,
 * naming its file and field, and leaves the old `cues.json`.
 */
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const USAGE = "[--film <dir>] [--json]";

const build: Command = {
  usage: USAGE,
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise cues build ${USAGE}`);
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    return { body: await engine.cuesBuild({ film }) };
  },
};

const cues: Command = { subcommands: { build } };

export default cues;
