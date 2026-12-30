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
  /** In the order of the table, which nothing changes. */
  finds: readonly Thing[];
  liked: number;
  /** Those that opened, were not left and were not refused. */
  found: number;
}

const of = (key: string, question: string, finds: readonly Thing[], answer?: string): Asked => ({
  ...{ key, question, answer, finds },
  liked: finds.filter(({ mark }) => mark === "like").length,
  found: finds.filter((one) => isThere(one) && one.mark !== "no").length,
});

export function placesOf(
  things: readonly Thing[],
  questions: readonly RoomQuestion[] | undefined,
): Asked[] {
  if (!questions) return [];
  const own = new Map(things.filter(isOn).map((one) => [one.id, one]));
  const asked = questions.map(({ question, answer, finds }, i) =>
    of(
      `q${i}`,
      question,
      finds.flatMap((id) => own.get(id) ?? []),
      answer,
    ),
  );
  const taken = new Set(questions.flatMap(({ finds }) => finds));
  const loose = [...own.values()].filter(({ id, kind }) => kind !== "yours" && !taken.has(id));
  return loose.length === 0 ? asked : [...asked, of(LOOSE, "Also found", loose)];
}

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
