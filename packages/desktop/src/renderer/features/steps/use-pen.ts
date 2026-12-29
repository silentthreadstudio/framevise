/**
 * What his notes are written with, on every step: which note is open, which ones wait, and where they
 * go. While he writes, a step that becomes ready is held back: nothing moves under his hands.
 */
import type { FindMark, RoomFilmResponse, StepId, Verdict } from "@framevise/spec";
import { type RefObject, useEffect, useReducer, useRef, useState } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import {
  type About,
  addNote,
  begin,
  changeDraft,
  type Draft,
  isWhole,
  type Mark,
  markRequest,
  takeAlong,
  type Update,
  useDraft,
} from "../../shared/review/draft.ts";
import { Changed, send } from "../../shared/review/send.ts";
import { inOrder, numbersOf, pickOf, type Standing, standing, stepOf } from "./model.ts";

/** What the things of a step need, to be written on. */
export interface Pen {
  /** Opens the bar on a thing. Absent where a note on a thing would reach nobody. */
  write?: ((about: About) => void) | undefined;
  /** Opens a note that waits. */
  edit(mark: Mark): void;
  /** Those that wait to go with his answer. */
  marks: readonly Mark[];
  /** Their numbers, by their keys: the same in the list and on the picture. */
  numbers: ReadonlyMap<string, number>;
  /** The one in the bar while it is open. */
  open: Mark | undefined;
  /** What a note is on when he just starts to write: the screen's own idea of what he looks at. */
  chosen: RefObject<(() => About | undefined) | undefined>;
}

/** What became of what he sent last. */
export type Sent = { notes: readonly string[] } | undefined;

export interface BarState {
  at: Standing;
  draft: Draft;
  update: Update;
  open: boolean;
  sending: boolean;
  error: string | undefined;
  sent: Sent;
  /** The step that became ready while he writes. */
  held: StepId | undefined;
  /** The step on screen became ready under his eyes. */
  news: boolean;
  numbers: ReadonlyMap<string, number>;
  start(): void;
  type(text: string): void;
  close(): void;
  add(): void;
  edit(mark: Mark): void;
  /** `shown`: what the button names, taken where he pressed none. */
  answer(verdict: Verdict, shown?: string): void;
  /** Sends all that waits to the team, which works. */
  tell(): void;
  /** Tells the team what he pressed on a find; false where it did not reach them. */
  mark(find: string, mark: FindMark): Promise<boolean>;
}

const PRESSED: Record<FindMark, string> = {
  like: "Like",
  no: "No",
  none: "Neither",
  again: "Try again",
  leave: "Leave it",
};

export function usePen(props: {
  gateId: string;
  detail: RoomFilmResponse;
  client: RoomClient;
  onRetry: (() => void) | undefined;
}): { detail: RoomFilmResponse; draft: Draft; update: Update; pen: Pen; bar?: BarState } {
  const { gateId, client, onRetry } = props;
  const { film } = props.detail;
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState<Sent>();
  const [news, setNews] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const busy = useRef(false);

  const now = standing(props.detail, gateId);
  const kept = useRef(props.detail);
  const was = standing(kept.current, gateId);
  const ready = now?.turn === "answer" || now?.turn === "elsewhere";
  const holds = open && ready && (now.stamp !== was?.stamp || now.gateId !== was.gateId);
  if (!holds) kept.current = props.detail;
  const detail = kept.current;
  const at = holds ? was : now;

  // With nobody to write to there is no bar, and the draft of the screen's own step stays as it is.
  const [draft, update] = useDraft(at?.gateId ?? gateId, at?.stamp ?? "");
  const chosen = useRef<() => About | undefined>(undefined);

  // The film went on while words waited on a step before: they come along, and are never lost.
  const target = at?.gateId;
  const stamp = at?.stamp;
  const others = detail.gates.map(({ gate }) => gate.gate_id).join(" ");
  useEffect(() => {
    if (!target || stamp === undefined || sending) return;
    for (const other of others.split(" ")) {
      if (other !== target && stepOf(other)) takeAlong(other, target, stamp);
    }
    redraw();
  }, [target, stamp, sending, others]);

  // It fills in under his eyes: the bar says so until he touches something.
  const seen = useRef(now);
  useEffect(() => {
    const before = seen.current;
    seen.current = now;
    if (now?.turn === "answer" && before && before.stamp !== now.stamp) setNews(true);
  });
  useEffect(() => {
    if (!news) return;
    const done = () => setNews(false);
    // Once the press is done: a bar that gets shorter before would take the button from under it.
    addEventListener("click", done);
    addEventListener("keydown", done);
    return () => {
      removeEventListener("click", done);
      removeEventListener("keydown", done);
    };
  }, [news]);

  const show = () => {
    setSent(undefined);
    setOpen(true);
  };
  const write = (about: About) => {
    update((d) => begin(d, about, true));
    show();
  };
  const edit = (mark: Mark) => {
    update((d) => (d.writing?.key === mark.key ? d : { ...addNote(d), writing: mark }));
    show();
  };
  const start = () => {
    if (!at) return;
    if (draft.writing?.text.trim()) return show();
    // Only what is asked has something chosen: to the team he writes on all of it, on the find or the
    // part of the plan he has open, or points.
    const own = chosen.current?.();
    const asked =
      at.turn === "answer" ||
      at.turn === "change" ||
      own?.at.find !== undefined ||
      own?.at.picture !== undefined ||
      own?.at.moment !== undefined;
    const about = asked ? own : undefined;
    write(about ?? { at: { step: at.step } });
  };
  const type = (text: string) => {
    setError(undefined);
    update((d) => (d.writing ? { ...d, writing: { ...d.writing, text } } : d));
  };
  const close = () => {
    setOpen(false);
    setError(undefined);
    update(({ writing, ...d }) => (writing?.text.trim() ? { ...d, writing } : d));
  };

  const failed = (e: unknown) => {
    onRetry?.();
    const why = e instanceof Error ? e.message : String(e);
    setError(
      e instanceof Changed
        ? "This changed while you looked at it. Look again; your words are kept."
        : `Not sent. ${why.charAt(0).toUpperCase()}${why.slice(1)}${/[.!?]$/.test(why) ? "" : "."}`,
    );
  };
  const once = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      failed(e);
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  /** While the team works nothing is answered: his notes go to them one by one, all with one press. */
  const tell = () =>
    void once(async () => {
      if (!at) return;
      const { marks = [] } = addNote(draft);
      update(addNote);
      setOpen(false);
      const notes: string[] = [];
      for (const mark of inOrder(marks)) {
        const { step } = mark.at;
        const last = detail.gates.find(({ gate }) => gate.stage === step)?.submission?.shown?.round;
        // A moment of the plan that is being written is of no round yet.
        const round = mark.at.moment === undefined ? last : undefined;
        const text = mark.text.trim();
        const { id } = await client.note(
          isWhole(mark) ? { film, text } : markRequest(film, mark, round),
        );
        notes.push(id);
        // Sent once: a second try after a failure must not send it twice. The step may have been
        // shown by then, which moved the words aside.
        update((d) => ({
          ...d,
          marks: d.marks?.filter(({ key }) => key !== mark.key) ?? [],
          earlier: d.earlier.filter(({ key }) => key !== mark.key),
        }));
      }
      setSent({ notes });
    });
  /** One press, and no note of his: the bar stays as it is. */
  const mark = async (find: string, mark: FindMark) => {
    let done = false;
    setError(undefined);
    try {
      await client.note({ film, text: PRESSED[mark], at: { step: "explore", find, mark } });
      done = true;
    } catch (e) {
      failed(e);
    }
    return done;
  };
  const add = () => {
    if (!now) return;
    // To what is there now: he may have written while the step became ready.
    changeDraft(now.gateId, now.stamp, addNote);
    setError(undefined);
    setOpen(false);
  };

  const answer = (verdict: Verdict, named?: string) =>
    void once(async () => {
      if (!at) return;
      const shown = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown;
      // A note alone picks nothing: what the button named goes only with the button's own answer.
      const pick = (shown && pickOf(at.step, shown.sheet, draft)) ?? named;
      const full = { ...addNote(draft), ...(pick ? { pick } : {}) };
      update(addNote);
      const keys = new Set(full.marks?.map(({ key }) => key));
      const round = shown?.round;
      await send({
        client,
        film,
        gateId: at.gateId,
        verdict,
        draft: full,
        round,
        // Sent once: a second try after a failure must not send it twice.
        sent: (key) =>
          update((d) => ({ ...d, marks: d.marks?.filter((mark) => mark.key !== key) ?? [] })),
      });
      setSent({ notes: [] });
      // The step may already read as answered, which moved the words aside.
      update(({ pick: _, order: __, mix: ___, ...d }) => ({
        ...d,
        marks: d.marks?.filter(({ key }) => !keys.has(key)) ?? [],
        earlier: d.earlier.filter(({ key }) => !keys.has(key)),
      }));
    });

  const numbers = numbersOf(draft);
  const pen: Pen = {
    write: !at || at.turn === "elsewhere" ? undefined : write,
    edit,
    marks: draft.marks ?? [],
    numbers,
    open: open ? draft.writing : undefined,
    chosen,
  };
  const held = holds ? now.step : undefined;
  return {
    detail,
    draft,
    update,
    pen,
    ...(at
      ? {
          bar: {
            ...{ at, draft, update, open, sending, error, sent, held, news, numbers },
            ...{ start, type, close, add, edit, answer, tell, mark },
          },
        }
      : {}),
  };
}
