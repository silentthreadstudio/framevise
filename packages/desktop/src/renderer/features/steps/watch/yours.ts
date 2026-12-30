/** What lies on the line of time of his: his comments and what came of them, in their colours. */
import type { SoundLane } from "@framevise/spec";
import type { Pin, Stretch } from "../../../shared/player/Timeline.tsx";
import type { Mark } from "../../../shared/review/draft.ts";
import { second } from "../../../shared/words.ts";
import { type AnswerAt, LANES, type State } from "../comments.ts";
import type { Said } from "../talk.ts";
import { ownKey } from "../use-clips.tsx";

type Tone = NonNullable<Pin["tone"]>;

const TONES: Partial<Record<State, Tone>> = {
  unsent: "his",
  sending: "his",
  sent: "team",
  onit: "team",
  done: "done",
};

/** How far each of his comments got: a promise is being worked on, however it was answered. */
export function tonesOf(said: readonly Said[]): ReadonlyMap<string, Tone> {
  const tones = new Map<string, Tone>();
  for (const one of said) {
    if (one.kind === "mine") tones.set(one.key, TONES[one.comment.state] ?? "said");
    if (one.kind !== "answer" || !one.answer.note || !one.promised) continue;
    const { state } = one.promised;
    tones.set(one.answer.note, state === "now" ? "team" : state === "done" ? "done" : "said");
  }
  return tones;
}

export function pinsOf(of: {
  /** Those whose second is on the clip on screen. */
  own: readonly Pin[];
  /** What came of what he asked for before, on the seconds where it is seen. */
  came: readonly AnswerAt[];
  said: readonly Said[];
}): Pin[] {
  const { own, came, said } = of;
  const tones = tonesOf(said);
  const numbers = new Map(
    said.flatMap((one) => (one.kind === "mine" ? [[one.key, one.comment.number] as const] : [])),
  );
  return [
    ...own.map((pin): Pin => {
      const { id, text } = pin.note;
      return {
        ...{ ...pin, number: numbers.get(ownKey(id)) ?? pin.number, words: text },
        tone: tones.get(ownKey(id)) ?? "his",
      };
    }),
    ...came.map(
      ({ key, number, time, done, words }): Pin => ({
        note: { id: key, kind: "frame", where: { time }, text: words, state: "open" },
        ...{ number, from: time, words, tone: done ? "done" : "said" },
      }),
    ),
  ].sort((a, b) => a.from - b.from);
}

/** The parts of the sound that his comments are on; the one he writes on lies on top. */
export function stretchesOf(said: readonly Said[], round: number, writing: Mark | undefined) {
  const tones = tonesOf(said);
  const label = (part: SoundLane, [from, to]: readonly [number, number], text: string) =>
    `Play it: ${LANES[part].toLowerCase()} from ${second(from)} to ${second(to)}${text ? `, ${text}` : ""}`;
  const stretches = said.flatMap((one): Stretch[] => {
    if (one.kind !== "mine" || one.key === writing?.key) return [];
    const { on, text } = one.comment;
    if (!on?.range || !on.part || on.part === "picture" || (on.at.round ?? round) !== round)
      return [];
    const [from, to] = on.range;
    return [
      {
        ...{ key: one.key, lane: on.part, from, to, tone: tones.get(one.key) ?? "his" },
        label: label(on.part, on.range, text),
      },
    ];
  });
  if (writing?.range && writing.part && writing.part !== "picture") {
    const [from, to] = writing.range;
    stretches.push({
      ...{ key: writing.key, lane: writing.part, from, to, tone: "his", open: true },
      label: label(writing.part, writing.range, writing.text),
    });
  }
  return stretches;
}

/** What is played to hear or see a place: a stretch as it is, and two seconds on both sides of a second. */
export const AROUND = 2;
export function aroundOf(of: {
  time?: number | undefined;
  range?: readonly [number, number] | undefined;
}): readonly [number, number] | undefined {
  if (of.range) return of.range;
  return of.time === undefined ? undefined : [Math.max(0, of.time - AROUND), of.time + AROUND];
}
