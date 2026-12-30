/**
 * What the person did on a gate, and the one rule about it: a pick and words belong to exactly what
 * was on screen when they were made. When the round or the files change, the pick is cleared and the
 * words are kept apart, never sent unless the person puts them back.
 */
import {
  type Box,
  type FormatId,
  type LookMix,
  type MomentChange,
  type MomentPut,
  momentChanges,
  type NoteAt,
  type NotePart,
  PLACES_MAX,
  type RoomFilmResponse,
  type RoomMessageNote,
  type RoomNoteRequest,
  type SheetMoment,
} from "@framevise/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { setAside } from "./model.ts";

/** A note on a still, kept until the decision: the engine has no way to take a note back. */
export interface DraftNote {
  key: string;
  moment: string;
  format: FormatId;
  /** The moment's time in the film, in seconds, when film.json gives it. */
  time?: number;
  region?: Box;
  text: string;
}

/** The note form as the person left it: not kept yet, so it holds up both verdicts. */
export interface OpenNote {
  moment: string;
  format: FormatId;
  text: string;
  fields: { x: string; y: string; w: string; h: string };
}

/**
 * A note on what a new film's step showed: on all of it, on an answer or a row, at a second of a
 * clip, on a place in its picture, or both. There may be many on one.
 */
export interface Mark {
  key: string;
  at: NoteAt;
  /** What it is on, as he read it; absent when it is on all of it. */
  on?: string | undefined;
  /** Seconds of the clip. */
  time?: number | undefined;
  /** From one second to another, in place of one. */
  range?: readonly [number, number] | undefined;
  /** The one thing there that it is about, where it is not all of it. */
  part?: NotePart | undefined;
  /** In the picture's own pixels. */
  region?: Box | undefined;
  /** The same thing in other places of the clip, beside `time`. */
  also?: readonly Place[] | undefined;
  text: string;
  /** Of a row he changed: what it was. `text` is the value he took instead, and no words of his. */
  was?: string | undefined;
  /** Not on a moment of the plan but what we see in one he added: which of these, from 1. */
  fresh?: number | undefined;
}

/** One place of a comment: a second, and a part of the picture there. */
export interface Place {
  time: number;
  region?: Box | undefined;
}

/** All places of a comment, the first first; none where it is on no second. */
export const placesOf = ({
  time,
  region,
  also,
}: Pick<Mark, "time" | "region" | "also">): Place[] =>
  time === undefined ? [] : [{ time, region }, ...(also ?? [])];

/** A second alone says nothing new where he marked a part of its picture. */
const samePlace = (had: Place, next: Place) =>
  Math.abs(had.time - next.time) < 1e-3 &&
  (!next.region || JSON.stringify(had.region) === JSON.stringify(next.region));

/** One more place for the words that are open. The same place twice is one. */
export function addPlace(mark: Mark, place: Place): Mark {
  const all = placesOf(mark);
  if (all.length === 0 || all.length > PLACES_MAX || all.some((one) => samePlace(one, place))) {
    return mark;
  }
  // A part marked in a picture that was meant as a whole says more of the same place.
  const at = place.region
    ? all.findIndex((one) => !one.region && Math.abs(one.time - place.time) < 1e-3)
    : -1;
  return withPlaces(mark, at < 0 ? [...all, place] : all.map((one, i) => (i === at ? place : one)));
}

/** The first of them is where the comment is; without any it stays where it was. */
export function withPlaces(mark: Mark, places: readonly Place[]): Mark {
  const [first, ...also] = places;
  if (!first) return mark;
  const { also: _, region: __, ...rest } = mark;
  return {
    ...{ ...rest, time: first.time },
    ...(first.region ? { region: first.region } : {}),
    ...(also.length > 0 ? { also } : {}),
  };
}

/** Marks another part of the picture at one of its places, the first is 0, or none. */
export function markPlace(mark: Mark, at: number, region: Box | undefined): Mark {
  if (at > 0) {
    const all = placesOf(mark);
    return withPlaces(
      mark,
      all.map((one, i) => (i === at ? { time: one.time, region } : one)),
    );
  }
  const { region: _, ...rest } = mark;
  return region ? { ...rest, region } : rest;
}

/** What the plan takes of a moment. */
const SEE_MAX = 300;

export type About = Omit<Mark, "key" | "text" | "was">;

/** On nothing in particular: words about the whole of it. */
export const isWhole = ({ at, time, range, region, fresh }: About) =>
  fresh === undefined &&
  !at.answer &&
  !at.row &&
  !at.picture &&
  !at.moment &&
  !at.ask &&
  !at.file &&
  !at.find &&
  !at.idea &&
  !at.take &&
  time === undefined &&
  !range &&
  !region;

/** There is something to send: words, or a version that he takes without any. */
export const says = ({ text, at }: Pick<Mark, "text" | "at">) =>
  text.trim() !== "" || at.use === true;

/** His words as they go out: a question that he answers has no place of its own, so they name it. */
export const spoken = (mark: Pick<Mark, "text"> & About): string =>
  isWhole(mark) && mark.on ? `To "${mark.on}": ${mark.text.trim()}` : mark.text.trim();

/** Words written about an earlier version. A region is not carried: it marked another picture. */
export interface Earlier {
  key: string;
  text: string;
  moment?: string;
  format?: FormatId;
  at?: NoteAt;
  on?: string;
  time?: number;
}

export interface Draft {
  /** The stamp of what was on screen. */
  on: string;
  note: string;
  pick?: string;
  notes: DraftNote[];
  /** Of Look: from which version each part comes, where not from the one he chose. */
  mix?: LookMix;
  /** Of a new film's step: the notes that go with his answer. */
  marks?: Mark[];
  /** Of the film plan: its moments as he wants them, and those of the plan he saw. */
  order?: { put: MomentPut[]; of: readonly SheetMoment[] };
  /** The one he has not finished. It never goes by itself, and nothing but he takes it away. */
  writing?: Mark;
  open?: OpenNote;
  earlier: Earlier[];
  /** Numbers the earlier words, so a number is never used twice. */
  next?: number;
}

/**
 * Names what a gate offers for decision: the round (how often it was decided) and the options, the
 * plan and the files. Files set apart from the approval do not count.
 */
export function stampOf(detail: RoomFilmResponse, gateId: string): string {
  const row = detail.gates.find((g) => g.gate.gate_id === gateId);
  const submission = row?.submission;
  const aside = new Set(submission && setAside(submission).map((f) => f.path));
  const text = JSON.stringify([
    detail.decisions.filter((d) => d.gate_id === gateId).length,
    row?.gate.status,
    row?.options,
    submission?.moments,
    submission?.truncated,
    // What a round showed never changes; a picture that was missing may still come into its place.
    submission?.shown
      ? []
      : submission?.files.filter((f) => !aside.has(f.path)).map((f) => [f.path, f.bytes]),
    // Added only when there is something to add, so other gates keep their stamps.
    ...(submission?.critics || submission?.criticsUnreadable
      ? [submission.critics ?? "unreadable"]
      : []),
    // What counts and is not listed; an engine that says none reads as before.
    ...(submission?.material ? [{ material: submission.material }] : []),
    ...(submission?.shown
      ? [{ round: submission.shown.round, sheet: submission.shown.sheet }]
      : []),
  ]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
}

/** What he changed of the film plan. */
export const orderChanges = ({ order }: { order?: Draft["order"] | undefined }): MomentChange[] =>
  order ? momentChanges(order.of, order.put) : [];

/** One change as he reads it, also when the plan is another one by then. */
const sentence = ({ what, name, from, to }: MomentChange): string =>
  what === "added" ? `${name}: ${to}` : `${name}: ${to}, not ${from}`;

/** The one he added as number `fresh`, in his order. */
const freshIn = (draft: Pick<Draft, "order">, fresh: number | undefined) =>
  draft.order?.put.filter((put) => !("of" in put))[(fresh ?? 0) - 1];

/** What a note says when what it was on is no longer on screen. */
const named = ({ on, text }: { on?: string | undefined; text: string }) =>
  on ? `${on}: ${text}` : text;

/** Clears the pick and moves every unsent word to `earlier`, for the version now stamped `on`. */
export function moveAside(draft: Draft, on: string): Draft {
  const stills = [...draft.notes, ...(draft.open?.text.trim() ? [draft.open] : [])];
  const words: (Omit<Earlier, "key"> & { key?: string })[] = [
    ...(draft.note.trim() ? [{ text: draft.note }] : []),
    ...stills.map((s) => ({
      ...("key" in s ? { key: s.key } : {}),
      moment: s.moment,
      format: s.format,
      text: s.text,
    })),
    // His order was of the moments he saw; as words he can still send it.
    ...(draft.order
      ? [{ at: { step: "plan" as const }, text: orderChanges(draft).map(sentence).join("\n") }]
      : []),
    ...(draft.marks ?? [])
      .filter((mark) => mark.text.trim() && mark.key !== draft.writing?.key)
      .map(({ key, at, on, time, text }) => ({
        ...{ key, at, text },
        ...(on ? { on } : {}),
        ...(time === undefined ? {} : { time }),
      })),
  ];
  const { writing } = draft;
  const from = draft.next ?? 0;
  return {
    on,
    note: "",
    notes: [],
    next: from + words.length,
    ...(writing?.text.trim()
      ? { writing: { key: writing.key, at: { step: writing.at.step }, text: named(writing) } }
      : {}),
    earlier: [
      ...draft.earlier,
      // A kept note holds on to its key, so one already on its way is still found once sent.
      ...words.map((word, i) => ({ key: `earlier-${from + i}`, ...word })),
    ],
  };
}

/** A stored draft as it stands for the version stamped `on`. */
export function settle(stored: unknown, on: string): Draft {
  const kept = (typeof stored === "object" && stored !== null ? stored : {}) as Partial<Draft>;
  const draft: Draft = {
    ...kept,
    on: typeof kept.on === "string" ? kept.on : "",
    note: typeof kept.note === "string" ? kept.note : "",
    notes: Array.isArray(kept.notes) ? kept.notes : [],
    earlier: Array.isArray(kept.earlier) ? kept.earlier : [],
    ...(Array.isArray(kept.marks) ? { marks: kept.marks } : {}),
    next: typeof kept.next === "number" ? kept.next : 0,
  };
  return draft.on === on ? draft : moveAside(draft, on);
}

/** The person puts earlier words back: into the note, or onto the still they named. */
export function putBack(draft: Draft, key: string, time?: number): Draft {
  const word = draft.earlier.find((e) => e.key === key);
  if (!word) return draft;
  const earlier = draft.earlier.filter((e) => e.key !== key);
  const { moment, format, text } = word;
  if (!moment || !format) {
    return { ...draft, earlier, note: draft.note.trim() ? `${draft.note}\n${text}` : text };
  }
  const note = { key, moment, format, text, ...(time === undefined ? {} : { time }) };
  return { ...draft, earlier, notes: [...draft.notes, note] };
}

/** Puts a mark as it is now in place of itself. No words take it away. */
export function writeMark(draft: Draft, mark: Mark): Draft {
  const marks = draft.marks ?? [];
  if (!says(mark)) return { ...draft, marks: marks.filter(({ key }) => key !== mark.key) };
  const known = marks.some(({ key }) => key === mark.key);
  return {
    ...draft,
    marks: known ? marks.map((one) => (one.key === mark.key ? mark : one)) : [...marks, mark],
  };
}

/** The open note joins those that wait. Without words it is gone, and so is the one it was. */
export function addNote({ writing, ...draft }: Draft): Draft {
  if (!writing) return draft;
  const text = writing.text.trim();
  const fresh = freshIn(draft, writing.fresh);
  const { order } = draft;
  if (fresh && order) {
    const { see: _, ...bare } = fresh as { see?: string; seconds: number };
    const own = text ? { ...bare, see: text.replace(/\s+/g, " ").slice(0, SEE_MAX) } : bare;
    return { ...draft, order: { ...order, put: order.put.map((p) => (p === fresh ? own : p)) } };
  }
  return writeMark(draft, { ...writing, text });
}

/**
 * He points at a thing to write on. Words on no thing yet are now on this one; those that are on
 * another are a note of their own when `adds`, else they come along.
 */
export function begin(draft: Draft, about: About, adds: boolean): Draft {
  const { writing } = draft;
  const done = adds && writing && says(writing) && !isWhole(writing);
  const fresh = freshIn(draft, about.fresh);
  const { key, text } = (!done && writing) || {
    key: `mark-${crypto.randomUUID()}`,
    text: (fresh && "see" in fresh && fresh.see) || "",
  };
  return { ...(done ? addNote(draft) : draft), writing: { ...about, key, text } };
}

/** Words about an earlier version wait again, on the whole of what is there now. */
export function bringBack(draft: Draft, key: string): Draft {
  const word = draft.earlier.find((e) => e.key === key);
  const step = word?.at?.step;
  if (!word || !step) return draft;
  const earlier = draft.earlier.filter((e) => e.key !== key);
  return writeMark({ ...draft, earlier }, { key, at: { step }, text: named(word) });
}

const placeOf = ({ at, time, range, part, region, also }: About, round: number | undefined) => ({
  ...(range ? { range: [...range] as [number, number] } : time === undefined ? {} : { time }),
  ...(part ? { part } : {}),
  ...(region ? { region } : {}),
  ...(time !== undefined && !range && also?.length
    ? {
        also: also.map((one) => ({
          time: one.time,
          ...(one.region ? { region: one.region } : {}),
        })),
      }
    : {}),
  at: round === undefined ? at : { ...at, round },
});

/** What a mark is sent as, about the round he saw. */
export const markRequest = (
  film: string,
  mark: Mark,
  round: number | undefined,
): RoomNoteRequest => ({ film, text: spoken(mark), ...placeOf(mark, round) });

/** The same as one of the notes of a message, which may be without words where he takes a version. */
export const messageNote = (mark: Mark, round: number | undefined): RoomMessageNote => ({
  ...(mark.text.trim() ? { text: spoken(mark) } : {}),
  ...placeOf(mark, round),
});

/** What he changed in the film plan, as words to the team. */
export const changesSaid = (draft: Pick<Draft, "order">): string[] =>
  orderChanges(draft).map(sentence);

export function noteRequest(film: string, draft: DraftNote): RoomNoteRequest {
  const { moment, format, time, region, text } = draft;
  return {
    film,
    text: `${moment}: ${text}`,
    format,
    ...(time === undefined ? {} : { time }),
    ...(region ? { region } : {}),
  };
}

export type Update = (change: (draft: Draft) => Draft) => void;

/** What the window's storage did not take. */
const memory = new Map<string, unknown>();
const keyOf = (gateId: string) => `fv-draft:${gateId}`;

function stored(gateId: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(keyOf(gateId)) ?? "null") ?? memory.get(gateId);
  } catch {
    return memory.get(gateId);
  }
}

function store(gateId: string, draft: Draft): void {
  memory.set(gateId, draft);
  try {
    localStorage.setItem(keyOf(gateId), JSON.stringify(draft));
  } catch {}
}

/** Changes a gate's draft for the version stamped `on`, whether or not that one is on screen yet. */
export const changeDraft = (gateId: string, on: string, change: (draft: Draft) => Draft) =>
  store(gateId, change(settle(stored(gateId), on)));

/** What he wrote on `from` and did not send comes along to `to`, to be used there or thrown away. */
export function takeAlong(from: string, to: string, on: string): void {
  const { earlier, writing } = moveAside(settle(stored(from), ""), "");
  if (earlier.length === 0 && !writing) return;
  changeDraft(to, on, (draft) => ({
    ...draft,
    earlier: [...draft.earlier, ...earlier],
    ...(writing && !draft.writing?.text.trim() ? { writing } : {}),
  }));
  store(from, settle({}, ""));
}

/**
 * The gate's draft, kept across leaving the gate, a reload and a restart. It is read from storage
 * on every change, so an answer that arrives after the person left still lands on the right words.
 */
export function useDraft(gateId: string, on: string): [Draft, Update] {
  const [, setTurn] = useState(0);
  const now = useRef(on);
  now.current = on;
  const update = useCallback<Update>(
    (change) => {
      changeDraft(gateId, now.current, change);
      setTurn((turn) => turn + 1);
    },
    [gateId],
  );
  // What a change of version moved aside is stored at once, so it cannot come back by itself.
  useEffect(() => changeDraft(gateId, on, (draft) => draft), [gateId, on]);
  return [settle(stored(gateId), on), update];
}
