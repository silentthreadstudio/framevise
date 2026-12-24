/**
 * A film's credit caps, as `createScheduler`'s `creditCaps` takes them: `budget.credits` of its
 * `film.json`, read from the folder at each call, so a cap lowered a moment ago is the one that
 * counts. The file is read as every file of a film is (`read.ts`): a link that leads out of the
 * folder is refused.
 */
import { BeatFilm } from "@framevise/spec";
import { RefusalError } from "../process/index.ts";
import { readFilmJson, withoutPath } from "./read.ts";

/**
 * A key of a film's own, as it may be said: cut short, quoted unless it is a plain word, and with
 * every character that is not printable ASCII written as its code, so that a control code reaches
 * no terminal and a look-alike letter is seen for what it is.
 */
export function shownKey(name: string): string {
  const short = name.length > 40 ? `${name.slice(0, 40)}...` : name;
  const safe = short.replace(
    /[^ -~]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return /^[\w.-]+$/.test(safe) ? safe : `"${safe}"`;
}

/** Why the `budget` of a film.json is refused, from where the spec's schema stopped. */
function badBudget(path: readonly PropertyKey[], unread: readonly string[]): string {
  const [field, name] = path.map(String);
  if (field === undefined) {
    const found = unread.length > 0 ? `, and not ${unread.map(shownKey).join(", ")}` : "";
    return `budget in film.json is not valid: it holds "credits" and "note"${found}`;
  }
  if (field !== "credits") return "budget.note in film.json is not valid: a note is text";
  if (name === undefined || name === "__proto__") {
    return (
      "budget.credits in film.json is not valid: it holds each provider's cap, such as " +
      '{"elevenlabs": 500}'
    );
  }
  return `budget.credits.${shownKey(name)} in film.json is not valid: a cap is a number of zero or more`;
}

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
    const message = withoutPath((e as Error).message);
    if (!(e instanceof RefusalError && e.body.error === "not_found")) throw new Error(message);
    const todo = message.startsWith("no film folder")
      ? "put the folder back, or open the film from where it is now"
      : "put the film's film.json back, with its cap under budget.credits";
    throw new Error(`${message}: ${todo}`);
  }
  if (typeof film !== "object" || film === null || Array.isArray(film)) {
    throw new Error("film.json holds no film");
  }
  const budget = BeatFilm.shape.budget.safeParse((film as { budget?: unknown }).budget);
  if (!budget.success) {
    const [issue] = budget.error.issues;
    const unread = issue?.code === "unrecognized_keys" ? issue.keys : [];
    throw new Error(badBudget(issue?.path ?? [], unread));
  }
  return budget.data?.credits ?? {};
}
