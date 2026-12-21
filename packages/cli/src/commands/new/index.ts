/**
 * `framevise new <slug> [--idea <file>] [--driver authored|voice] [--dir <path>]`: the engine makes
 * the film folder `<dir>/<slug>` (`--dir` defaults to the current folder) with a `film.json`
 * skeleton and `idea.md`, and registers it in film mode. The idea file is read here and its words
 * are kept as they are. The answer's notes say what the film still needs.
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { IDEA_MAX, NewFilmDriver, Slug } from "@framevise/spec";
import { hasControl, quoted } from "../../control/index.ts";
import { linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const USAGE = "<slug> [--idea <file>] [--driver authored|voice] [--dir <path>] [--json]";

export const NO_IDEA =
  "idea.md is empty: it must hold your own words about the film before research starts";
export const VOICE_DRIVER =
  "film.json keeps an authored driver until the script stage locks the real voice take";

const newCommand: Command = {
  usage: USAGE,
  options: { idea: { type: "string" }, driver: { type: "string" }, dir: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [slug, ...extra] = positionals;
    if (slug === undefined || extra.length > 0) throw new UsageError(`framevise new ${USAGE}`);
    if (values.film !== undefined) throw new UsageError("new takes --dir <path>, not --film");
    if (!Slug.safeParse(slug).success) {
      throw new UsageError(`${quoted(slug)} is not a slug: lowercase words joined by -`);
    }
    const driver = NewFilmDriver.safeParse(values.driver ?? "authored");
    if (!driver.success) throw new UsageError("--driver is authored or voice");
    const dir = values.dir as string | undefined;
    if (dir === "") throw new UsageError("--dir needs a folder: pass --dir <path>");
    const root = resolve(dir ?? ".");
    if (hasControl(root)) {
      throw new UsageError(`the folder ${quoted(root)} holds a control character`);
    }
    const file = values.idea as string | undefined;
    const idea = file === undefined ? undefined : readIdea(file);

    const engine = await linkEngine();
    const film = await engine.newFilm({
      slug,
      root,
      driver: driver.data,
      ...(idea === undefined ? {} : { idea }),
    });
    const notes = [
      ...(idea?.trim() ? [] : [NO_IDEA]),
      ...(driver.data === "voice" ? [VOICE_DRIVER] : []),
    ];
    return { body: { ...film, notes } };
  },
};

/** The idea file's text, unchanged (a byte order mark included); it must be a UTF-8 text file. */
function readIdea(file: string): string {
  const bad = (why: string) => new UsageError(`the idea file ${quoted(file)} ${why}`);
  if (file === "") throw new UsageError("--idea needs a file: pass --idea <file>");
  let bytes: Buffer;
  try {
    const stat = statSync(file);
    // A pipe or a device could block or never end.
    if (!stat.isFile()) throw bad("is not a file");
    if (stat.size > IDEA_MAX) throw bad(`is over ${IDEA_MAX} bytes`);
    bytes = readFileSync(file);
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw bad(`cannot be read (${String((e as { code?: unknown }).code)})`);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw bad("is not UTF-8 text");
  }
}

export default newCommand;
