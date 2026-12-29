/** What he takes into his look from the other ones, in words. */
import { LOOK_PARTS, type LookMix, type LookPart, type SheetAnswer } from "@framevise/spec";

/** A, B, C: the letter that a version goes by. */
export const letterOf = (at: number) => String.fromCharCode(65 + at);

/** The parts that come from another one, each with the place of that one. */
const taken = (
  answers: readonly SheetAnswer[],
  pick: string | undefined,
  mix: LookMix | undefined,
): { at: number; parts: LookPart[] }[] =>
  answers.flatMap(({ id }, at) => {
    const parts = id === pick ? [] : LOOK_PARTS.filter((part) => mix?.[part] === id);
    return parts.length > 0 ? [{ at, parts }] : [];
  });

const listed = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** "A with B’s movement", for the button; none where nothing is mixed. */
export function mixWords(
  answers: readonly SheetAnswer[],
  pick: string | undefined,
  mix: LookMix | undefined,
): string | undefined {
  const own = answers.findIndex(({ id }) => id === pick);
  const from = taken(answers, pick, mix);
  if (own < 0 || from.length === 0) return undefined;
  const others = from.map(({ at, parts }) => `${letterOf(at)}’s ${listed(parts)}`);
  return `${letterOf(own)} with ${listed(others)}`;
}

const SAYS: Record<LookPart, (name: string) => string> = {
  movement: (name) => `that moves like ${name}`,
  letters: (name) => `with the letters of ${name}`,
  colours: (name) => `in the colours of ${name}`,
};

/** "Cut paper, that moves like Ink pop"; none where nothing is mixed. */
export function mixSays(
  answers: readonly SheetAnswer[],
  pick: string | undefined,
  mix: LookMix | undefined,
): string | undefined {
  const own = answers.find(({ id }) => id === pick);
  const from = taken(answers, pick, mix);
  if (!own || from.length === 0) return undefined;
  const more = from.flatMap(({ at, parts }) =>
    parts.map((part) => SAYS[part](answers[at]?.title ?? "")),
  );
  return [own.title, ...more].join(", ");
}

/** What goes from the one at `at` into his: "Its movement goes into A". */
export function goesInto(
  answers: readonly SheetAnswer[],
  pick: string | undefined,
  mix: LookMix | undefined,
  at: number,
): string | undefined {
  const own = answers.findIndex(({ id }) => id === pick);
  const parts = taken(answers, pick, mix).find((one) => one.at === at)?.parts;
  if (own < 0 || !parts) return undefined;
  const many = parts.length > 1 || parts[0] !== "movement";
  // "Its movement goes", "its letters go".
  return `Its ${listed(parts)} ${many ? "go" : "goes"} into ${letterOf(own)}`;
}
