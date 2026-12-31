/**
 * `framevise new <slug> [--title <words>] [--after <film>] [--format <id>] [--idea <file>]
 * [--dir <path>] [--pages <own|hyperframes>]`: the engine makes the film folder `<dir>/<slug>` and
 * registers it, at its first step. `--title` is its name as people read it. `--dir` defaults to the folder framevise is installed in, at or
 * above the current one, or else framevise's own, `~/Framevise`; only where nothing is set up is it
 * the current one. It is never a hidden folder. `--after` makes a new version of a film,
 * in a folder beside it. The idea file is read here and its words are kept as they are, in
 * `idea.md`. framevise draws the pages of the film itself, unless `--pages hyperframes` has
 * HyperFrames draw them, in the earlier steps.
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { FilmTitle, FormatId, IDEA_MAX, PagesBy, Slug } from "@framevise/spec";
import { hasControl, quoted } from "../../control/index.ts";
import { linkEngine } from "../../engine-link/index.ts";
import { isHidden, newFilmRoot } from "../../engine-link/root.ts";
import type { Command } from "../../main.ts";
import { told, UsageError } from "../../output/index.ts";

const USAGE =
  "<slug> [--title <words>] [--after <film>] [--format <id>] [--idea <file>] [--dir <path>] [--pages <own|hyperframes>] [--json]";

const newCommand: Command = {
  usage: USAGE,
  options: {
    title: { type: "string" },
    after: { type: "string" },
    format: { type: "string" },
    idea: { type: "string" },
    dir: { type: "string" },
    pages: { type: "string" },
  },
  run: async ({ positionals, values }) => {
    const [slug, ...extra] = positionals;
    if (slug === undefined || extra.length > 0) throw new UsageError(`framevise new ${USAGE}`);
    if (values.film !== undefined) throw new UsageError("new takes --dir <path>, not --film");
    if (!Slug.safeParse(slug).success) {
      throw new UsageError(
        `${quoted(slug)} is not a name for a film: use small letters, digits and -`,
      );
    }
    const title = FilmTitle.optional().safeParse(values.title);
    if (!title.success) {
      throw new UsageError("--title is one line of words, as people read the film's name");
    }
    const after = values.after as string | undefined;
    if (after !== undefined && !Slug.safeParse(after).success) {
      throw new UsageError(`${quoted(after)} is not the name of a film: write its folder's name`);
    }
    if (after !== undefined && values.dir !== undefined) {
      throw new UsageError("--after makes the film beside the other one: leave --dir out");
    }
    const dir = values.dir as string | undefined;
    if (dir === "") throw new UsageError("--dir needs a folder: pass --dir <path>");
    const here = process.cwd();
    const root = dir === undefined ? newFilmRoot(here) : resolve(dir);
    if (hasControl(root)) {
      throw new UsageError(`the folder ${quoted(root)} holds a control character`);
    }
    if (dir !== undefined && isHidden(root)) {
      throw new UsageError(
        `the folder ${quoted(root)} is hidden, and nobody would find the film there: leave --dir out, or name another folder`,
      );
    }
    const format = FormatId.optional().safeParse(values.format);
    if (!format.success) {
      throw new UsageError(`--format is one of ${FormatId.options.join(", ")}`);
    }
    const pages = PagesBy.optional().safeParse(values.pages);
    if (!pages.success) {
      throw new UsageError(
        "--pages is own, for pages framevise draws itself, or hyperframes: leave it out for own",
      );
    }
    const file = values.idea as string | undefined;
    const idea = file === undefined ? undefined : readIdea(file);

    const engine = await linkEngine();
    try {
      const film = await engine.newFilm({
        slug,
        ...(title.data === undefined ? {} : { title: title.data }),
        root,
        ...(after === undefined ? {} : { after }),
        ...(idea === undefined ? {} : { idea }),
        ...(format.data === undefined ? {} : { format: format.data }),
        ...(pages.data === undefined ? {} : { pages: pages.data }),
      });
      const now = await engine.next({ film: film.dir });
      const lines = now && "lines" in now ? now.lines : [];
      const elsewhere = dir === undefined && after === undefined && root !== here;
      const made = `Made in ${film.dir}${elsewhere ? ", not in the folder you are in now" : ""}.`;
      return { body: { ...film, now }, text: [made, ...lines] };
    } catch (e) {
      return told(e);
    }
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
