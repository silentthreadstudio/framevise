/**
 * A film's credit caps, as `createScheduler`'s `creditCaps` takes them: `budget.credits` of its
 * `film.json`, read from the folder at each call, so a cap lowered a moment ago is the one that
 * counts. The file is read as every file of a film is (`read.ts`): a link that leads out of the
 * folder is refused.
 */
import { BeatFilm } from "@framevise/spec";
import { readFilmJson, withoutPath } from "./read.ts";

/**
 * The caps of the film at `dir` by provider; `{}` when it writes none. Throws, in words for the
 * owner, when `film.json` cannot be read or its `budget` is not what the spec says: the rest of the
 * film is not checked here.
 */
export function capsOf(dir: string): Readonly<Record<string, number>> {
  let film: unknown;
  try {
    film = readFilmJson(dir, "film.json");
  } catch (e) {
    throw new Error(withoutPath((e as Error).message));
  }
  if (typeof film !== "object" || film === null || Array.isArray(film)) {
    throw new Error("film.json holds no film");
  }
  const budget = BeatFilm.shape.budget.safeParse((film as { budget?: unknown }).budget);
  if (!budget.success) {
    const [issue] = budget.error.issues;
    const at = ["budget", ...(issue?.path ?? [])].join(".");
    throw new Error(
      `${at} in film.json is not valid (${issue?.message}): a cap is a number of zero or more, ` +
        "under budget.credits",
    );
  }
  return budget.data?.credits ?? {};
}
