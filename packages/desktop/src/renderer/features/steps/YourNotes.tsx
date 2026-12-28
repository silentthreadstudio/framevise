/**
 * His notes, in one list at the left of every step: the same when it is his turn and while the team
 * works. A note here is sent by nobody but him, with the one button in the bar.
 */
import type { RoomFilmResponse } from "@framevise/spec";
import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import {
  bringBack,
  isWhole,
  type Mark,
  orderChanges,
  writeMark,
} from "../../shared/review/draft.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { clock } from "../../shared/words.ts";
import { inOrder, struck } from "./model.ts";
import { brief, onNow, orderOf, reorder, undo } from "./plan/order.ts";
import { shownFor, Thumb } from "./Thumb.tsx";
import type { BarState } from "./use-pen.ts";

const Slot = createContext<ReactNode>(null);
/** Gives every page of a step the one list to put where its words are. */
export const NotesSlot = Slot.Provider;
/** The list, in its place on the page. Nothing while there is none. */
export const YourNotes = () => useContext(Slot);

export interface NotesProps {
  bar: BarState;
  detail: RoomFilmResponse;
  client: RoomClient;
  /** Changes when the files must be loaded again. */
  revision: string;
}

/** On nothing in particular; with one version to see, a note on it is on all of it too. */
function onAll(mark: Mark, detail: RoomFilmResponse) {
  const { at, time, region } = mark;
  const answers = shownFor(detail, mark)?.sheet.answers ?? [];
  const alone = answers.length === 1 && at.answer !== undefined;
  return isWhole(mark) || (alone && time === undefined && !region);
}

/** Where a note is, in the few words over it: its second, its thing, or all of it. */
export function whereOf(mark: Mark, detail: RoomFilmResponse, order?: BarState["draft"]["order"]) {
  const { at, on, time } = mark;
  const sheet = detail.gates.find(({ gate }) => gate.stage === at.step)?.submission?.shown?.sheet;
  if (onAll(mark, detail)) return "On all of it";
  // Its second may be another by now: he moved it, or one before it.
  if (at.moment !== undefined && order && sheet?.moments) {
    return `At ${onNow(sheet.moments, order.put, { of: at.moment, time })}`;
  }
  if (at.moment !== undefined && on) return `At ${on}`;
  // With one clip on screen its second says it all.
  if (time !== undefined && (sheet?.answers?.length ?? 0) < 2) return `At ${clock(time)}`;
  return `On ${on ?? "this"}`;
}

export function NotesList({ bar, detail, client, revision }: NotesProps) {
  const { draft, update, at } = bar;
  const { earlier, order } = draft;
  const list = useRef<HTMLElement>(null);
  const moments = detail.gates.find(({ gate }) => gate.gate_id === at.gateId)?.submission?.shown
    ?.sheet.moments;
  const all = draft.marks ?? [];
  const notes = inOrder(all.filter(({ was }) => was === undefined));
  const rows = all.filter(({ was }) => was !== undefined);
  const changes = moments ? orderChanges({ order }) : [];
  const url = (path: string) => client.mediaUrl(detail.film, path, revision);

  // One that was just added is brought into view, wherever the list stands.
  const last = useRef(notes.length);
  useEffect(() => {
    const more = notes.length > last.current;
    last.current = notes.length;
    if (more) list.current?.scrollIntoView({ block: "nearest" });
  }, [notes.length]);

  if (notes.length + rows.length + changes.length + earlier.length === 0) return null;
  /** What he pressed goes away with its note: the keyboard goes on in the bar. */
  const gone = (change: () => void) => () => {
    change();
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLElement>(".bar-write")?.focus({ preventScroll: true });
      }
    });
  };
  const drop = (mark: Mark) => gone(() => update((d) => writeMark(d, { ...mark, text: "" })));
  return (
    <section ref={list} className="your-notes" aria-labelledby="your-notes">
      <header>
        <h2 id="your-notes">Your notes</h2>
        {notes.length + rows.length + changes.length > 0 && (
          <small>They wait for you to send them</small>
        )}
      </header>
      <ul>
        {notes.map((mark) => {
          const where = whereOf(mark, detail, order);
          const open = bar.open && draft.writing?.key === mark.key;
          return (
            <li key={mark.key} data-note="" data-open={open ? "" : undefined}>
              <b className="note-number">{bar.numbers.get(mark.key)}</b>
              <div className="note-words">
                <strong dir="auto">{where}</strong>
                <p dir="auto">{mark.text}</p>
              </div>
              <div className="note-side">
                {!onAll(mark, detail) && <Thumb mark={mark} detail={detail} url={url} />}
                <span className="note-keys">
                  <button
                    type="button"
                    className="quiet"
                    aria-label={`Change note ${bar.numbers.get(mark.key)}, ${where}`}
                    title="Change"
                    onClick={() => bar.edit(mark)}
                  >
                    <Icon name="pencil" />
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    aria-label={`Delete note ${bar.numbers.get(mark.key)}, ${where}`}
                    title="Delete"
                    onClick={drop(mark)}
                  >
                    <Icon name="bin" />
                  </button>
                </span>
              </div>
            </li>
          );
        })}
        {changes.map((change) => (
          <Changed
            key={`${change.what}-${change.of}`}
            {...brief(change)}
            onUndo={gone(() =>
              update((d) => (moments ? reorder(d, moments, undo(orderOf(d, moments), change)) : d)),
            )}
          />
        ))}
        {rows.map((mark) => (
          <Changed
            key={mark.key}
            on={mark.on ?? ""}
            was={mark.was}
            now={mark.text}
            onUndo={drop(mark)}
          />
        ))}
        {/* Words on what is no longer there are not sent unless he says so. */}
        {earlier.map(({ key, on, text }) => (
          <li key={key} data-before="">
            <div className="note-words">
              <strong dir="auto">From before{on && `, ${on}`}</strong>
              <p dir="auto">{text}</p>
            </div>
            <div className="note-side">
              <span className="note-keys">
                <Button onClick={gone(() => update((d) => bringBack(d, key)))}>Use it</Button>
                <button
                  type="button"
                  className="quiet"
                  aria-label={`Delete: ${text}`}
                  title="Delete"
                  onClick={gone(() =>
                    update((d) => ({ ...d, earlier: d.earlier.filter((one) => one.key !== key) })),
                  )}
                >
                  <Icon name="bin" />
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A row or the order of the plan that he changed: what it is now, and what it was. */
function Changed(props: { on: string; was?: string | undefined; now: string; onUndo(): void }) {
  const { on, was, now, onUndo } = props;
  return (
    <li data-change="">
      <div className="note-words">
        <strong dir="auto">{on}</strong>
        <p dir="auto">
          {was && (
            <>
              <s>
                <span className="sr-only">not </span>
                {struck(was, now)}
              </s>{" "}
            </>
          )}
          {now}
        </p>
      </div>
      <div className="note-side">
        <span className="note-keys">
          <Button aria-label={`Undo: ${on}, ${now}`} onClick={onUndo}>
            Undo
          </Button>
        </span>
      </div>
    </li>
  );
}
