/**
 * A step he has said yes to, opened again from the line at the top: he looks at all of it, and nothing
 * changes. The words at its left say what he chose and wrote; the bar leads back.
 */
import { type Note, type RoomFilmResponse, STEP_NAMES, type StepId } from "@framevise/spec";
import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import { Icon, Line, Tag } from "../../shared/ui/index.ts";
import { question, spotOf } from "./model.ts";

const Slot = createContext<ReactNode>(undefined);
export const LookedBackSlot = Slot.Provider;
/** What a page says in place of its question, where he only looks back at it. */
export const useLookedBack = () => useContext(Slot);

export function LookedBack({ step, detail }: { step: StepId; detail: RoomFilmResponse }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  const shown = row?.submission?.shown;
  const title = shown?.sheet.answers?.find(({ id }) => id === decision?.pick)?.title;
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        You look back at {STEP_NAMES[step]}
      </h1>
      <h2 className="pane-name">You chose</h2>
      <Line chosen name={shortName(title ?? shown?.sheet.title ?? STEP_NAMES[step])}>
        <Tag tone="owner" icon="done">
          {title ? "Your pick" : decision?.brought ? "You brought it" : "Your yes"}
        </Tag>
      </Line>
    </>
  );
}

/** What the Director asked in a step, and his answer to it; nothing where he gave none. */
export function Answered({ step, detail }: { step: StepId; detail: RoomFilmResponse }) {
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  const sheet = row?.submission?.shown?.sheet;
  const own = sheet?.answers?.find(({ id }) => id === decision?.pick);
  if (!sheet || !own) return null;
  return (
    <section className="answered">
      <p dir="auto">{question(step, sheet)}</p>
      <p className="answered-own" dir="auto">
        <Icon name="done" />
        <span>
          <span className="sr-only">You answered: </span>
          {own.title}
        </span>
      </p>
    </section>
  );
}

/** "Picozul" of "Picozul — a sky full of numbers": all of it is said beside its picture. */
const shortName = (title: string) => title.split(/\s+[—–]\s+/)[0] ?? title;

/** His own words to a step, as he wrote them: to his yes, and his notes on what he said yes to. */
export function wroteTo(detail: RoomFilmResponse, step: StepId) {
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const shown = row?.submission?.shown;
  const note = row?.gate.status === "decided" ? row.gate.decision?.note : undefined;
  const notes = detail.notes.filter(
    ({ where, to }) =>
      to !== "team" &&
      where.at?.step === step &&
      !where.at.mark &&
      (where.at.round ?? shown?.round) === shown?.round,
  );
  const spot = ({ where }: Note) => shown && spotOf(where, shown.sheet, []);
  return { note, notes: notes.map((one) => ({ id: one.id, text: one.text, where: spot(one) })) };
}

export function YouWrote({ detail, step }: { detail: RoomFilmResponse; step: StepId }) {
  const { note, notes } = wroteTo(detail, step);
  if (!note && notes.length === 0) return null;
  return (
    <section className="you-wrote" aria-label="You wrote">
      <h2 className="pane-name">You wrote</h2>
      {note && <p dir="auto">“{note}”</p>}
      {notes.map(({ id, text, where }) => (
        <p key={id} dir="auto">
          {where && <span className="muted">{where}: </span>}“{text}”
        </p>
      ))}
    </section>
  );
}
