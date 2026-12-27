/**
 * What the person did on a gate, and the one rule about it: a pick and words belong to exactly what
 * was on screen when they were made. When the round or the files change, the pick is cleared and the
 * words are kept apart, never sent unless the person puts them back.
 */
import type { Box, FormatId, NoteAt, RoomFilmResponse, RoomNoteRequest } from "@framevise/spec";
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

/** A note on an answer or a row of what a new film's step showed. There is one for each. */
export interface Pin {
  at: NoteAt;
  text: string;
}

/**
 * A note on a picture or a clip that a new film's step showed: on all of it, at one of its seconds,
 * on a place in it, or both. There may be many on one.
 */
export interface Mark {
  key: string;
  at: NoteAt;
  /** Seconds of the clip. */
  time?: number | undefined;
  /** In the picture's own pixels. */
  region?: Box | undefined;
  text: string;
}

export const pinKey = ({ step, answer, row }: NoteAt) =>
  [step, answer && `answer-${answer}`, row && `row-${row}`].filter(Boolean).join(".");

/** Words written about an earlier version. A region is not carried: it marked another picture. */
export interface Earlier {
  key: string;
  text: string;
  moment?: string;
  format?: FormatId;
  at?: NoteAt;
  time?: number;
}

export interface Draft {
  /** The stamp of what was on screen. */
  on: string;
  note: string;
  pick?: string;
  notes: DraftNote[];
  pins?: Pin[];
  marks?: Mark[];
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
    submission?.files.filter((f) => !aside.has(f.path)).map((f) => [f.path, f.bytes]),
    // Added only when there is something to add, so other gates keep their stamps.
    ...(submission?.critics || submission?.criticsUnreadable
      ? [submission.critics ?? "unreadable"]
      : []),
    // What counts and is not listed; an engine that says none reads as before.
    ...(submission?.material ? [{ material: submission.material }] : []),
    ...(submission?.shown ? [{ shown: submission.shown }] : []),
  ]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
}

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
    ...(draft.pins ?? []).filter((p) => p.text.trim()).map(({ at, text }) => ({ at, text })),
    ...(draft.marks ?? [])
      .filter((mark) => mark.text.trim())
      .map(({ key, at, time, text }) => ({
        ...{ key, at, text },
        ...(time === undefined ? {} : { time }),
      })),
  ];
  const from = draft.next ?? 0;
  return {
    on,
    note: "",
    notes: [],
    next: from + words.length,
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
    ...(Array.isArray(kept.pins) ? { pins: kept.pins } : {}),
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

/** Writes on an answer or a row. No words take the note away. */
export function writePin(draft: Draft, at: NoteAt, text: string): Draft {
  const others = (draft.pins ?? []).filter((pin) => pinKey(pin.at) !== pinKey(at));
  return { ...draft, pins: text ? [...others, { at, text }] : others };
}

/** Puts a mark as it is now in place of itself. No words take it away. */
export function writeMark(draft: Draft, mark: Mark): Draft {
  const marks = draft.marks ?? [];
  if (!mark.text) return { ...draft, marks: marks.filter(({ key }) => key !== mark.key) };
  const known = marks.some(({ key }) => key === mark.key);
  return {
    ...draft,
    marks: known ? marks.map((one) => (one.key === mark.key ? mark : one)) : [...marks, mark],
  };
}

/** What a mark is sent as, about the round he saw. */
export function markRequest(film: string, mark: Mark, round: number | undefined): RoomNoteRequest {
  const { at, time, region, text } = mark;
  return {
    film,
    text: text.trim(),
    ...(time === undefined ? {} : { time }),
    ...(region ? { region } : {}),
    at: round === undefined ? at : { ...at, round },
  };
}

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

/**
 * The gate's draft, kept across leaving the gate, a reload and a restart. It is read from storage
 * on every change, so an answer that arrives after the person left still lands on the right words.
 */
export function useDraft(gateId: string, on: string): [Draft, Update] {
  const key = `fv-draft:${gateId}`;
  const memory = useRef<unknown>(undefined);
  const read = useCallback(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") ?? memory.current;
    } catch {
      return memory.current;
    }
  }, [key]);
  const write = useCallback(
    (next: Draft) => {
      memory.current = next;
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
    },
    [key],
  );
  const [, setTurn] = useState(0);
  const now = useRef(on);
  now.current = on;
  const update = useCallback<Update>(
    (change) => {
      write(change(settle(read(), now.current)));
      setTurn((turn) => turn + 1);
    },
    [read, write],
  );
  // What a change of version moved aside is stored at once, so it cannot come back by itself.
  useEffect(() => write(settle(read(), on)), [on, read, write]);
  return [settle(read(), on), update];
}
