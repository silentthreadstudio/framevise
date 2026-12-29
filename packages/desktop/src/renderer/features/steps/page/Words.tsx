/** What stands over the words of a page: the way to the answer, trouble, and what was answered. */
import { type Decision, type Note, type Sheet, STEP_NAMES, type StepId } from "@framevise/spec";
import type { ReactNode } from "react";
import { Onward, type StepViewProps, Told } from "../Around.tsx";
import { useLookedBack } from "../LookedBack.tsx";
import { spotOf } from "../model.ts";
import { Said } from "../Said.tsx";
import { type Of, ofRound } from "./shown.ts";

export const SkipToAnswer = () => (
  <button
    type="button"
    className="step-skip"
    onClick={() =>
      document.querySelector<HTMLElement>(".bar-text:not(:disabled), .one-bar .bar-main")?.focus()
    }
  >
    Go to your answer
  </button>
);

export const Quote = ({ head, children }: { head: string; children: ReactNode }) => (
  <div className="quote">
    <strong>{head}</strong>
    {children}
  </div>
);

/** What he wrote on the round before. The rows he changed say so themselves. */
export function Asked(props: { asked: Decision; notes: readonly Note[]; sheet: Sheet }) {
  const { asked, notes, sheet } = props;
  if (!asked.note && notes.length === 0) return null;
  return (
    <Quote head={notes.length + (asked.note ? 1 : 0) === 1 ? "Your note" : "Your notes"}>
      {asked.note && <p dir="auto">{asked.note}</p>}
      {notes.map(({ id, where, text, reply }) => {
        const place = spotOf(where, sheet, []);
        return (
          <p key={id} dir="auto">
            {place && <span className="muted">{place}: </span>}
            {text}
            {reply && <span className="reply-line"> The Director: {reply}</span>}
          </p>
        );
      })}
    </Quote>
  );
}

export function Head(props: {
  page: StepViewProps & { back: { to: StepId; go(): void } | undefined };
  of?: Of | undefined;
  /** Says how he answered, where the step does not. */
  said?: boolean;
  /** Says what he asked for last time, where the step does not. */
  asks?: boolean;
  /** What he reads in the place of its question, and then nothing else of it. */
  children: ReactNode;
}) {
  const { page, of, children } = props;
  const lookedBack = useLookedBack();
  return (
    <>
      <SkipToAnswer />
      <Told
        stale={page.stale}
        failed={of?.failed ?? false}
        onRetry={page.onRetry}
        online={page.online}
      />
      {page.back && (
        <>
          <p className="part-looked">Nothing changes here. {STEP_NAMES[page.step]} has your yes.</p>
          {lookedBack}
        </>
      )}
      {of?.decision && !page.back && props.said !== false && (
        <Said
          decision={of.decision}
          picked={of.picked}
          notes={ofRound(of.notes, of.round, of.round)}
          place={({ where }) => spotOf(where, of.sheet, [])}
        >
          <Onward {...page} sheet={of.sheet} verdict={of.decision.verdict} />
        </Said>
      )}
      {of?.asked && !page.back && props.asks !== false && (
        <Asked
          asked={of.asked}
          notes={ofRound(of.notes, of.round - 1, of.round)}
          sheet={of.sheet}
        />
      )}
      {!page.back && children}
    </>
  );
}
