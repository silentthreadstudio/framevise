/**
 * What his notes are written with, on every step: which note is open, which ones wait, and where they
 * go. While he writes or plays, what becomes ready is held back: nothing moves under his hands.
 */
import {
  type Box,
  type FindMark,
  type Idea,
  MESSAGE_NOTES_MAX,
  type RoomFilmResponse,
  type StepId,
  type Verdict,
} from "@framevise/spec";
import { type RefObject, useEffect, useReducer, useRef, useState } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import {
  type About,
  addNote,
  addPlace,
  begin,
  bringBack,
  changeDraft,
  changesSaid,
  type Draft,
  isWhole,
  type Mark,
  markPlace,
  messageNote,
  placesOf,
  says,
  takeAlong,
  type Update,
  useDraft,
  withPlaces,
} from "../../shared/review/draft.ts";
import { Changed, send } from "../../shared/review/send.ts";
import { useMatch } from "../../shared/ui/match.ts";
import { move } from "../../shared/ui/move.ts";
import { type Flying, nextNumber, numbersIn, roundNow, threadOf } from "./comments.ts";
import { withNames } from "./compare/sets.ts";
import { inOrder, isWatched, pickOf, type Standing, standing, stepOf } from "./model.ts";
import { growingOf } from "./watch/grow.ts";

/** What the things of a step need, to be written on. */
export interface Pen {
  /** Opens the bar on a thing. Absent where a note on a thing would reach nobody. */
  write?: ((about: About) => void) | undefined;
  /** Opens a note that waits. */
  edit(mark: Mark): void;
  /** Those that wait to go with his answer. */
  marks: readonly Mark[];
  /** Their numbers, by their keys: the same in the panel, on the picture and on the line of time. */
  numbers: ReadonlyMap<string, number>;
  /** The one in the bar while it is open. */
  open: Mark | undefined;
  /** What a note is on when he just starts to write: the screen's own idea of what he looks at. */
  chosen: RefObject<(() => About | undefined) | undefined>;
  /** Changes the marked part at one of the places of the open words, the first is 0. */
  area(place: number, region: Box | undefined): void;
  /** He adds places to the words that are open: a press on the picture is one more. */
  adding: boolean;
  /** Brings a second on screen; the step that has one says how. */
  goTo: RefObject<((time: number) => void) | undefined>;
}

export interface BarState {
  at: Standing;
  draft: Draft;
  update: Update;
  /** The panel of comments is open. */
  open: boolean;
  sending: boolean;
  error: string | undefined;
  /** Comments on their way. */
  flying: readonly Flying[];
  /** What became ready under his hands and waits until he looks: the step, and which round of it. */
  held: { step: StepId; round: number } | undefined;
  /** Shows what is held. */
  see(): void;
  /** The step on screen became ready under his eyes. */
  news: boolean;
  numbers: ReadonlyMap<string, number>;
  /** Opens the panel and takes up a comment. */
  start(): void;
  /** Opens the panel to read, and writes nothing. */
  look(): void;
  type(text: string): void;
  close(): void;
  add(): void;
  edit(mark: Mark): void;
  /** `shown`: what the button names, taken where he pressed none. */
  answer(verdict: Verdict, shown?: string): void;
  /** Sends all that he wrote to the team, also what is still in the field. It answers nothing. */
  tell(): void;
  /** Sends what is in the field alone; the comments that wait go on waiting. */
  tellNow(): void;
  /** One comment in many places: whether he adds some now. */
  adding: boolean;
  addPlaces(on: boolean): void;
  dropPlace(at: number): void;
  goTo(time: number): void;
  /** Takes one of the ideas: at once, or with words of his that he writes first. */
  take(idea: Idea, words: boolean): void;
  /** Sends one wish at once; words of his on the same version go in it. */
  ask(about: About, text: string): void;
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

/** The panel stays as he left it, until his yes takes him to the next page. */
const kept = new Map<string, boolean>();

/** The window has the width for the page and the panel beside each other. */
const WIDE = "(min-width: 900px)";

/** So long after a press, or after it played, he still has his hands on the page. */
const HANDS_MS = 6_000;
let touched = 0;
if (typeof addEventListener !== "undefined") {
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    addEventListener(
      type,
      () => {
        touched = Date.now();
      },
      { capture: true, passive: true },
    );
  }
}
/**
 * What he has opened over the picture, or made as large as the screen. The frames are named with
 * their page: the readout of every player has a `data-frames` too, which counts them.
 */
const LOOKS_INTO = ".page-see[data-frames], .compare, :root[data-full]";
/** He plays it, looks into it, or did a moment ago. */
const busyHands = () => {
  const now =
    document.documentElement.dataset.playing !== undefined ||
    document.querySelector(LOOKS_INTO) !== null;
  // The end of the film is no press: he still has the time after it.
  if (now) touched = Date.now();
  return Date.now() - touched < HANDS_MS;
};
/** How often it is looked whether he is done, once something waits for that. */
const DONE_MS = 500;

/** The round that a step shows; 0 while it shows none. */
const roundOf = ({ gates }: RoomFilmResponse, at: Standing | undefined): number =>
  gates.find(({ gate }) => gate.gate_id === at?.gateId)?.submission?.shown?.round ?? 0;
/** There is something of it to watch: a round, or the film as far as it is. */
const plays = (detail: RoomFilmResponse, at: Standing | undefined) =>
  roundOf(detail, at) > 0 || growingOf(detail) !== undefined;

/** Words about an earlier version wait like the rest: one press sends all that he wrote. */
export function withEarlier(draft: Draft, step: StepId): Draft {
  const here = draft.earlier.map((word) =>
    word.at?.step ? { ...word, at: { ...word.at, step } } : word,
  );
  let all: Draft = { ...draft, earlier: here };
  for (const { key } of here) all = bringBack(all, key);
  return all;
}

export function usePen(props: {
  gateId: string;
  detail: RoomFilmResponse;
  client: RoomClient;
  onRetry: (() => void) | undefined;
}): { detail: RoomFilmResponse; draft: Draft; update: Update; pen: Pen; bar?: BarState } {
  const { gateId, client, onRetry } = props;
  const { film } = props.detail;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [flying, setFlying] = useState<readonly Flying[]>([]);
  const [news, setNews] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const busy = useRef(false);

  const now = standing(props.detail, gateId);
  const held_ = useRef(props.detail);
  const was = standing(held_.current, gateId);
  const ready = now?.turn === "answer" || now?.turn === "elsewhere";
  /** There are words in the field: nothing moves under his hands. */
  const words = useRef(false);
  const fresh = ready && (now.stamp !== was?.stamp || now.gateId !== was.gateId);
  /** The version he has asked for. */
  const looked = useRef<string>(undefined);
  const key = now && `${now.gateId} ${now.stamp}`;
  const same = now?.gateId === was?.gateId && plays(held_.current, now);
  const holds = fresh && looked.current !== key && (words.current || (same && busyHands()));
  if (!holds) held_.current = props.detail;
  // That he is done with what he had in his hands tells nobody: then what waited comes by itself.
  useEffect(() => {
    if (!holds) return;
    const timer = setInterval(() => {
      if (!words.current && !busyHands()) redraw();
    }, DONE_MS);
    return () => clearInterval(timer);
  }, [holds]);
  const detail = held_.current;
  const at = holds ? was : now;
  // What is watched has its talk beside it. A window that gets narrow has the page alone again.
  const wide = useMatch(WIDE);
  // Once the film is done its page is about the files, until he wants to say something.
  const talks =
    wide && isWatched(stepOf(gateId) ?? "intent") && plays(detail, at) && at?.turn !== "change";
  const open = kept.get(film) ?? talks;
  const setOpen = (next: boolean) => {
    const change = () => {
      kept.set(film, next);
      redraw();
    };
    if (next === open) change();
    else move("side", change);
  };

  // With nobody to write to there is no bar, and the draft of the screen's own step stays as it is.
  const [draft, update] = useDraft(at?.gateId ?? gateId, at?.stamp ?? "");
  words.current = open && Boolean(draft.writing && says(draft.writing));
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

  const show = () => setOpen(true);
  const [asksPlaces, addPlaces] = useState(false);
  const adding = asksPlaces && open && draft.writing?.time !== undefined;
  const writingKey = draft.writing?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words have their own places
  useEffect(() => addPlaces(false), [writingKey, open]);
  const goTo = useRef<(time: number) => void>(undefined);
  const dropPlace = (at: number) =>
    update((d) =>
      d.writing
        ? {
            ...d,
            writing: withPlaces(
              d.writing,
              placesOf(d.writing).filter((_, i) => i !== at),
            ),
          }
        : d,
    );
  const write = (about: About) => {
    const { time } = about;
    const own = draft.writing?.at;
    // A comment on a sound has places in time alone.
    const heard = draft.writing?.part && draft.writing.part !== "picture";
    const region = heard ? undefined : about.region;
    if (adding && time !== undefined && own?.step === about.at.step) {
      if (own.answer !== about.at.answer) return;
      return update((d) =>
        d.writing ? { ...d, writing: addPlace(d.writing, { time, region }) } : d,
      );
    }
    // He marks a part of the picture he writes about: the words stay, and are about that part.
    const { writing } = draft;
    const here =
      region &&
      writing &&
      says(writing) &&
      // What he takes is a comment by itself.
      (writing.at.idea ?? writing.at.take) === undefined &&
      own?.step === about.at.step &&
      own.answer === about.at.answer &&
      (writing.time ?? time) === time;
    if (here) {
      const { also } = writing;
      update((d) => ({
        ...d,
        writing: { ...about, ...(also ? { also } : {}), key: writing.key, text: writing.text },
      }));
    } else update((d) => begin(d, about, true));
    show();
  };
  const edit = (mark: Mark) => {
    update((d) => (d.writing?.key === mark.key ? d : { ...addNote(d), writing: mark }));
    show();
  };
  const start = () => {
    if (!at) return;
    if (draft.writing && says(draft.writing)) return show();
    // What he said it is about stays, also before his first word.
    if (draft.writing?.range) return show();
    if (open && draft.writing && (draft.writing.part || isWhole(draft.writing))) return;
    // Only what is asked has something chosen: to the team he writes on all of it, on the find or the
    // part of the plan he has open, or points.
    const own = chosen.current?.();
    const asked =
      // A question that is put to him.
      (own !== undefined && isWhole(own)) ||
      at.turn === "answer" ||
      at.turn === "change" ||
      growingOf(detail) !== undefined ||
      own?.at.find !== undefined ||
      own?.at.picture !== undefined ||
      own?.at.moment !== undefined;
    const about = asked ? own : undefined;
    write(about ?? { at: { step: at.step } });
  };
  const type = (text: string) => {
    setError(undefined);
    addPlaces(false);
    // The first letter stops what plays, and the comment is on the second he sees then.
    const { writing } = draft;
    const begins =
      writing?.time !== undefined && !writing.region && !writing.also && !writing.text.trim();
    const own = begins && text.trim() ? chosen.current?.() : undefined;
    const seen = own?.at.step === writing?.at.step && own?.time !== undefined ? own : undefined;
    update((d) => (d.writing ? { ...d, writing: { ...d.writing, ...seen, text } } : d));
  };
  const close = () => {
    setOpen(false);
    setError(undefined);
    update(({ writing, ...d }) => (writing && says(writing) ? { ...d, writing } : d));
  };

  const look = () => show();
  /** All that waits, as it goes: shown as on its way at once. */
  const fly = (full: Draft, step: StepId) => {
    const decisions = props.detail.decisions.filter(
      ({ gate_id }) => gate_id === `${film}.${step}`,
    ).length;
    const going = inOrder(full.marks?.filter(({ was }) => was === undefined) ?? []);
    setFlying((all) => [
      ...all,
      ...going.map((mark) => ({ key: mark.key, mark, step, arrived: false, decisions })),
    ]);
  };
  const arrived = (key: string, id?: string) =>
    setFlying((all) =>
      all.map((one) => (one.key === key ? { ...one, arrived: true, ...(id ? { id } : {}) } : one)),
    );
  /** What did not arrive waits again where it was. */
  const landed = () => setFlying((all) => all.filter((one) => one.arrived));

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
      landed();
      failed(e);
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  /** The same press again, after one that failed, is the same message: nothing arrives twice. */
  const posted = useRef({ what: "", id: "" });
  const post = async (marks: readonly Mark[]) => {
    const notes = marks.map((mark) => {
      const { step, idea } = mark.at;
      const others = detail.places?.find(({ versions }) => versions.some(({ id }) => id === idea));
      const last = detail.gates.find(({ gate }) => gate.stage === step)?.submission?.shown?.round;
      // A moment of the plan that is being written is of no round yet.
      const named = others ? withNames(mark.text, others.versions, idea) : mark.text;
      return messageNote(
        { ...mark, text: named },
        mark.at.moment !== undefined && detail.draft ? undefined : last,
      );
    });
    const what = JSON.stringify(notes);
    if (posted.current.what !== what) {
      posted.current = { what, id: `send-${crypto.randomUUID()}` };
    }
    for (let from = 0; from < notes.length; from += MESSAGE_NOTES_MAX) {
      const some = await client.message({
        film,
        id: from === 0 ? posted.current.id : `${posted.current.id}-${from}`,
        notes: notes.slice(from, from + MESSAGE_NOTES_MAX),
      });
      for (const [i, { id }] of some.entries()) {
        const key = marks[from + i]?.key;
        if (key === undefined) continue;
        arrived(key, id);
        // The step may have been shown anew by now, which moved the words aside.
        update((d) => ({
          ...d,
          marks: d.marks?.filter((mark) => mark.key !== key) ?? [],
          earlier: d.earlier.filter((word) => word.key !== key),
        }));
      }
    }
    posted.current = { what: "", id: "" };
  };
  const tell = () => {
    // After his last yes a word of his opens the film again: that is an answer to it.
    if (at?.turn === "change") return answer("changes");
    void once(async () => {
      if (!at) return;
      const full = withEarlier(addNote(draft), at.step);
      update(() => full);
      // What he changed in the plan goes as words: nothing but his yes takes it over.
      const said: Mark[] = changesSaid(full).map((text, i) => ({
        ...{ key: `change-${i}`, at: { step: at.step }, text },
      }));
      const rows = (full.marks ?? []).map((mark) =>
        mark.was === undefined
          ? mark
          : { ...mark, text: `${mark.on}: ${mark.text}, not ${mark.was}`, was: undefined },
      );
      const marks = [...said, ...inOrder(rows)];
      if (marks.length === 0) return;
      fly({ ...full, marks }, at.step);
      await post(marks);
      update(({ order: _, ...d }) => d);
    });
  };
  const tellNow = () => {
    const key = draft.writing?.key;
    // What did not arrive waits with the others.
    const full = addNote(draft);
    const mark = full.marks?.find((one) => one.key === key);
    if (!at || !mark) return;
    if (at.turn === "change") return answer("changes", undefined, mark);
    void once(async () => {
      update(() => full);
      fly({ ...full, marks: [mark] }, at.step);
      await post([mark]);
    });
  };
  const take = (idea: Idea, more: boolean) => {
    if (!at) return;
    const about: About = {
      at: { step: at.step, idea: idea.id, use: true },
      on: idea.title,
    };
    if (more) return write(about);
    void once(async () => {
      const mark = { ...about, key: `mark-${crypto.randomUUID()}`, text: "" };
      fly({ ...draft, marks: [mark] }, at.step);
      await post([mark]);
    });
  };
  const ask = (about: About, text: string) =>
    void once(async () => {
      if (!at) return;
      const mark = { ...about, key: `mark-${crypto.randomUUID()}`, text };
      fly({ ...draft, marks: [mark] }, at.step);
      await post([mark]);
      update(({ writing, ...d }) =>
        writing && (writing.at.idea === undefined || !says(writing)) ? { ...d, writing } : d,
      );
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
    redraw();
  };

  /** `only`: of all his comments this one goes with it. */
  const answer = (verdict: Verdict, named?: string, only?: Mark) =>
    void once(async () => {
      if (!at) return;
      const shown = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown;
      // A note alone picks nothing: what the button named goes only with the button's own answer.
      const pick = (shown && pickOf(at.step, shown.sheet, draft)) ?? named;
      const all = withEarlier(addNote(draft), at.step);
      const own = only ? { ...all, marks: [only] } : all;
      const full = { ...own, ...(pick ? { pick } : {}) };
      update(
        () => ({ ...full, marks: all.marks, ...(draft.pick ? {} : { pick: undefined }) }) as Draft,
      );
      fly(full, at.step);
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
        sent: (key, id) => {
          arrived(key, id);
          update((d) => ({ ...d, marks: d.marks?.filter((mark) => mark.key !== key) ?? [] }));
        },
      });
      for (const key of keys) arrived(key as string);
      if (verdict === "approve") kept.delete(film);
      // The step may already read as answered, which moved the words aside.
      update(({ pick: _, order: __, mix: ___, ...d }) => ({
        ...d,
        marks: d.marks?.filter(({ key }) => !keys.has(key)) ?? [],
        earlier: d.earlier.filter(({ key }) => !keys.has(key)),
      }));
    });

  // One numbering for the panel, the things and the line of time.
  const step = at?.step ?? stepOf(gateId) ?? "intent";
  const shownStep = stepOf(gateId) ?? step;
  const rounds = threadOf({
    detail,
    step: shownStep,
    draft: shownStep === step ? draft : undefined,
    flying,
    writing: draft.writing?.key,
  });
  const round = roundNow(detail, shownStep);
  const numbers = numbersIn(rounds, round);
  if (draft.writing && !numbers.has(draft.writing.key)) {
    numbers.set(draft.writing.key, nextNumber(rounds));
  }
  const pen: Pen = {
    write: !at || at.turn === "elsewhere" ? undefined : write,
    edit,
    marks: draft.marks ?? [],
    numbers,
    open: open ? draft.writing : undefined,
    ...{ chosen, adding, goTo },
    area: (place, region) =>
      update((d) => (d.writing ? { ...d, writing: markPlace(d.writing, place, region) } : d)),
  };
  const held = holds ? { step: now.step, round: roundOf(props.detail, now) } : undefined;
  const see = () => {
    looked.current = key;
    redraw();
  };
  return {
    detail,
    draft,
    update,
    pen,
    ...(at
      ? {
          bar: {
            ...{ at, draft, update, open, sending, error, flying, held, news, numbers },
            ...{ start, look, see, type, close, add, edit, answer, tell, tellNow, take, ask, mark },
            ...{ adding, addPlaces, dropPlace, goTo: (time: number) => goTo.current?.(time) },
          },
        }
      : {}),
  };
}
