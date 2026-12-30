/** Voices and songs to choose from: which there are, which he has of each part, and what he picks. */
import type { SheetTake, SoundPart, StepId, TakenParts } from "@framevise/spec";
import { type Draft, isWhole, type Mark, says } from "../../../shared/review/draft.ts";
import type { Said } from "../talk.ts";

const MANY: Record<SoundPart, string> = { voice: "voices", music: "songs", effects: "effects" };
const ONE: Record<SoundPart, string> = { voice: "1 voice", music: "1 song", effects: "Effects" };
const PARTS = ["voice", "music", "effects"] as const;

/** The takes of each part, as they were sent; `number` is the key he presses. */
export interface Group {
  part: SoundPart;
  name: string;
  takes: readonly { take: SheetTake; number: number }[];
}

export function groupsOf(takes: readonly SheetTake[]): Group[] {
  let number = 0;
  return PARTS.flatMap((part) => {
    const own = takes.filter((take) => take.part === part);
    if (own.length === 0) return [];
    const name = own.length > 1 ? `${own.length} ${MANY[part]}` : ONE[part];
    return [{ part, name, takes: own.map((take) => ({ take, number: ++number })) }];
  });
}

/** "3 voices", or "Voices and songs". */
export function nameTakes(groups: readonly Group[]): string {
  if (groups.length === 1) return groups[0]?.name ?? "";
  const words = groups.map(({ part }) => MANY[part]).join(" and ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Voices", for a place where there is room for one word. */
export const namePart = (part: SoundPart): string =>
  MANY[part].charAt(0).toUpperCase() + MANY[part].slice(1);

/** Those he has: what the engine tells, and what he sent since. */
export function takenTakes(
  takes: readonly SheetTake[],
  told: TakenParts | undefined,
  said: readonly Said[],
  round: number,
): TakenParts {
  const all: TakenParts = { ...told };
  for (const one of said) {
    if (one.kind !== "mine" || one.comment.state === "unsent") continue;
    const at = one.comment.on?.at;
    if (!at?.take || !at.use || (at.round ?? round) !== round) continue;
    const take = takes.find(({ id }) => id === at.take);
    if (take) all[take.part] = take.id;
  }
  return all;
}

/** Those he picked and has not sent, one of each part. */
export function pickedTakes(draft: Draft, step: StepId, takes: readonly SheetTake[]): TakenParts {
  const all: TakenParts = {};
  for (const mark of [...(draft.marks ?? []), ...(draft.writing ? [draft.writing] : [])]) {
    const { at } = mark;
    const take = at.step === step && at.use && takes.find(({ id }) => id === at.take);
    if (take) all[take.part] = take.id;
  }
  return all;
}

/**
 * One press takes it into the field, another lets it go; the words that are there stay. Of each part
 * he has one, and a song takes no voice away.
 */
export function pickTake(
  draft: Draft,
  step: StepId,
  take: SheetTake,
  takes: readonly SheetTake[],
): Draft {
  const rivals = new Set(takes.flatMap(({ id, part }) => (part === take.part ? [id] : [])));
  const same = ({ at }: Mark) => at.step === step && at.take !== undefined && rivals.has(at.take);
  const { writing, ...rest } = draft;
  const own = writing && same(writing) ? writing : undefined;
  const before = rest.marks?.find((mark) => same(mark) && mark.at.use);
  const marks = (rest.marks ?? []).filter((mark) => mark !== before);
  const base = before ? { ...rest, marks } : rest;
  const had = own?.at.use ? own.at.take : before?.at.take;
  if (had === take.id) {
    // Let go: his words stay, on what they were written on.
    if (!own) return before?.text ? { ...base, writing: before } : { ...base, ...kept(writing) };
    return own.text.trim() ? { ...base, writing: { ...own, at: { step, take: take.id } } } : base;
  }
  const free = !writing || own || !says(writing) || isWhole(writing);
  const words = own ?? (free ? (writing ?? before) : before);
  return {
    ...(free || !writing ? base : { ...base, marks: [...marks, writing] }),
    writing: {
      ...{ key: words?.key ?? `mark-${crypto.randomUUID()}`, text: words?.text ?? "" },
      ...{ at: { step, take: take.id, use: true }, on: take.title },
    },
  };
}
const kept = (writing: Mark | undefined) => (writing ? { writing } : {});

/** The same sentence of each, the one he pressed first; only those that have it. */
export function sameLine(takes: readonly SheetTake[], from: SheetTake, line: number): SheetTake[] {
  const others = takes.filter((one) => one.part === from.part && one.id !== from.id);
  return [from, ...others].filter(({ lines }) => lines?.[line] !== undefined);
}

/** The sentence that is said at a second, or the one before it. */
export const lineAt = ({ lines = [] }: SheetTake, second: number): number =>
  lines.findLastIndex(({ from }) => second >= from - 0.02);
