/** How the page of one part says what is known of it, in few words. */
import type { momentChanges, NewIn } from "@framevise/spec";
import type { Tile } from "./order.ts";

/** "3.5 seconds". */
export const long = (seconds: number) => {
  const n = Math.round(seconds * 10) / 10;
  return `${n} ${n === 1 ? "second" : "seconds"}`;
};

/** What is new in the picture, in the two lines that a card has room for: "Camera", "light +1". */
export function newWords([first, second, ...more]: readonly NewIn[] = []): string[] | undefined {
  if (!first) return undefined;
  const words = [first.charAt(0).toUpperCase() + first.slice(1)];
  if (second) words.push(more.length > 0 ? `${second} +${more.length}` : second);
  return words;
}

/** What he changed of a part himself, a word for each. */
export function wordsOf(
  { of, at, now }: Tile,
  changes: ReturnType<typeof momentChanges>,
): string[] {
  return changes.flatMap(({ what, of: n }) => {
    if (of === undefined) return what === "added" && n === (at ?? -1) + 1 ? ["Added"] : [];
    if (n !== of || what === "added" || what === "removed") return [];
    if (what === "moved") return ["Moved"];
    return [now.seconds > (now.was?.seconds ?? 0) ? "Longer" : "Shorter"];
  });
}

/** A new sentence starts after a full stop and a space: "At 10.2 it" is one. */
const SENTENCE = /(?<=[.!?]["”]?)\s+(?=[\p{Lu}\p{N}"“^])/u;
/** As much as two sentences may be before only the first stands. */
const LEAD = 150;

/** The one or two sentences that stand under the name of a part. */
export function lead(see: string): string {
  const [first = "", second] = see.split(SENTENCE);
  const both = second ? `${first} ${second}` : first;
  return both.length <= LEAD ? both : first;
}

/** What one hears, up to its first turn: "Half a second of near-silence, then one hard PECK". */
export function heard(hear: string): string {
  const [first = ""] = hear.split(/(?<=[.!?])\s+|;\s+|\s+[—–]\s+/);
  return first.replace(/[.,;:]$/, "");
}
