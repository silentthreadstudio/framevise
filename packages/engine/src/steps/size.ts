/** How big the film is meant to be, as film.json has it, and what the Director reads of it. */
import { FilmSize, type StepId } from "@framevise/spec";
import { readFilmJson } from "../film/read.ts";

/** The size of the film in `dir`; undefined where nobody has said one, and then it is small. */
export function sizeIn(dir: string): FilmSize | undefined {
  try {
    const { size } = (readFilmJson(dir, "film.json") ?? {}) as { size?: unknown };
    return FilmSize.safeParse(size).data;
  } catch {
    // Half written, or gone: who needs the file says so.
    return undefined;
  }
}

/** The row of Intent that asks for it, as the Director writes it. */
export const SIZE_ROW =
  '{ "name": "How big", "value": "Small, because one joke carries it", "size": "small", ' +
  '"others": [{ "value": "Showpiece, every scene another world", "size": "showpiece" }] }';

/** What the size asks for in `step`, in one line. */
export function sizeLine(step: StepId, size: FilmSize | undefined, asks = ASKS[step]): string {
  if (step === "intent" && size === undefined) {
    return `Size: not said yet, and without it the film is small. Propose small or showpiece as a row, with the reason in it: ${SIZE_ROW}`;
  }
  if (step === "explore" && size === undefined) {
    return 'Size: small, as nobody said it. Did the user write that they want it big? Then have a helper write "size": "showpiece" into film.json now.';
  }
  return size === "showpiece" ? `Size: showpiece.${asks ? ` ${asks}` : ""}` : "Size: small.";
}

const ASKS: Partial<Record<StepId, string>> = {
  explore: "One direction at least could not be made with one place and one view.",
  plan: 'Each moment says in "new" and "newIn" what is new in the picture, and two or three have "hard": true, the hardest to make.',
  cut: "Before you show the first whole version, look at it once as a stranger, write its three weakest moments into film/parts.md and have them made better. One that is still weak goes once more to its maker if a quarter of the time is left.",
};
