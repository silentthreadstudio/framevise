/** The places of Explore after "Everything": one for each question, and one for what answers none. */
import type { RoomQuestion } from "@framevise/spec";
import { isOn, isThere, type Thing } from "./things.ts";

export const ALL = "all";
export const LOOSE = "loose";

export interface Asked {
  key: string;
  question: string;
  /** What the team knows so far. */
  answer?: string | undefined;
  /** Only he can tell it: why it is asked. Absent on a question of the team. */
  why?: string | undefined;
  /** In the order of the table, which nothing changes. */
  finds: readonly Thing[];
  liked: number;
  /** Those that opened, were not left and were not refused. */
  found: number;
}

const of = (
  key: string,
  question: string,
  finds: readonly Thing[],
  { answer, forHim, why }: Partial<RoomQuestion> = {},
): Asked => ({
  ...{ key, question, answer, finds },
  why: forHim && why,
  liked: finds.filter(({ mark }) => mark === "like").length,
  found: finds.filter((one) => isThere(one) && one.mark !== "no").length,
});

export function placesOf(
  things: readonly Thing[],
  questions: readonly RoomQuestion[] | undefined,
): Asked[] {
  if (!questions) return [];
  const own = new Map(things.filter(isOn).map((one) => [one.id, one]));
  const asked = questions.map((one, i) =>
    of(
      `q${i}`,
      one.question,
      one.finds.flatMap((id) => own.get(id) ?? []),
      one,
    ),
  );
  const taken = new Set(questions.flatMap(({ finds }) => finds));
  const loose = [...own.values()].filter(({ id, kind }) => kind !== "yours" && !taken.has(id));
  return loose.length === 0 ? asked : [...asked, of(LOOSE, "Also found", loose)];
}

/** A question that waits for his words. */
export const waits = ({ why, answer }: Asked) => why !== undefined && !answer;

/**
 * What of the canvas he comes to: where he was, or a question that waits for him, or all of it. A
 * question of the team is never opened for him.
 */
export const placeFor = (places: readonly Asked[], kept: string | undefined): string =>
  kept !== undefined && places.some(({ key }) => key === kept)
    ? kept
    : ((kept === ALL ? undefined : places.find(waits)?.key) ?? ALL);

/**
 * Which of the two places he comes to: the ways where he was not here since they are ready, else
 * where he was. Asked once when he comes: a page never changes its place by itself.
 */
export function comesTo(
  kept: { at?: "canvas" | "ways" | undefined; ways?: number | undefined } | undefined,
  now: { ways: number; round: number | undefined; pending: boolean; back: boolean },
): "canvas" | "ways" {
  if (now.ways === 0) return "canvas";
  if (now.back || (now.pending && kept?.ways !== now.round)) return "ways";
  return kept?.at ?? (now.pending ? "ways" : "canvas");
}
