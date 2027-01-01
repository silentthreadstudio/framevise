/**
 * The box, closed, at the bottom right: one row, the field where he writes and the step's yes. Over
 * it a line each for who works, for what came of his comments, and for the question he answers.
 */
import type { RoomFilmResponse, StepId } from "@framevise/spec";
import type { RefObject } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { type State, teamHas } from "../comments.ts";
import { CrewLines } from "../team/Crew.tsx";
import type { BarState } from "../use-pen.ts";
import { Keys } from "./Keys.tsx";
import type { Main } from "./StepBar.tsx";
import { SuggestLine } from "./Suggest.tsx";
import type { Suggested } from "./use-suggest.ts";

export interface Arrived {
  words: string;
  see(): void;
}

/** Something new is here, and nothing moved under his hands: he brings it. */
export function Arrives({ of }: { of: Arrived | undefined }) {
  if (!of) return null;
  return (
    <p className="box-arrived" role="status">
      <Icon name="film" />
      <strong>{of.words}</strong>
      <button type="button" className="bare box-see" onClick={of.see}>
        See it
      </button>
    </p>
  );
}

export function Box(props: {
  bar: BarState | undefined;
  detail: RoomFilmResponse;
  step: StepId;
  keys: readonly Main[];
  opener: RefObject<HTMLButtonElement | null>;
  /** What came of his comments, not yet looked at. */
  news: string | undefined;
  sent: { state: State | "stopped"; words: string } | undefined;
  /** A new round that waits until he looks. */
  arrived: Arrived | undefined;
  /** A tool that the Director would like to have. */
  suggest: Suggested | undefined;
  trouble: string | undefined;
  /** What the Director asks; the panel has all of it. */
  question: string | undefined;
  /** Why there is no yes yet. */
  later?: string | undefined;
  /** He looks back: nothing to write. */
  back: boolean;
  /** How many comments are only here. */
  unsent: number;
  /** What the field says while it is empty. */
  asks: string;
  /** The words still in the field. */
  written: string;
  /** How many comments the step has, of every round. */
  held: number;
  look(): void;
}) {
  const { bar, detail, step, keys, opener, news, sent, trouble, back, unsent, written, held } =
    props;
  const { question } = props;
  const reads = back && held > 0;
  return (
    <section
      className="box"
      // One button alone needs no frame round it.
      data-alone={back && !reads ? "" : undefined}
      aria-label="You and the team"
    >
      {trouble && (
        <p className="box-trouble" role="alert">
          {trouble}
        </p>
      )}
      <Arrives of={props.arrived} />
      {teamHas(detail, step) && !back && (
        <div className="box-crew">
          <CrewLines detail={detail} />
        </div>
      )}
      {!back && <SuggestLine of={props.suggest} look={props.look} />}
      {news ? (
        <p className="box-line" data-state="done">
          <Icon name="done" />
          <strong>{news}</strong>
          <button type="button" className="bare box-see" onClick={props.look}>
            See it
          </button>
        </p>
      ) : (
        sent && (
          <p className="box-line" data-state={sent.state === "sending" ? "sent" : sent.state}>
            <span className="state-dot" aria-hidden="true" />
            <strong>{sent.words}</strong>
            <button type="button" className="bare box-see" onClick={props.look}>
              See it
            </button>
          </p>
        )
      )}
      {unsent > 0 && (
        <p className="box-line" data-state="unsent">
          <span className="state-dot" aria-hidden="true" />
          <strong>
            {unsent} {unsent === 1 ? "comment" : "comments"} not sent yet
          </strong>
          <button type="button" className="bare box-see" onClick={props.look}>
            See {unsent === 1 ? "it" : "them"}
          </button>
        </p>
      )}
      {question && (
        <button
          type="button"
          className="bare box-ask"
          title={question}
          aria-expanded="false"
          onClick={props.look}
        >
          <span dir="auto">{question}</span>
        </button>
      )}
      {props.later && <p className="box-later">{props.later}</p>}
      <div className="box-row">
        {bar && (
          <button
            type="button"
            ref={opener}
            className="bare box-write"
            data-written={written ? "" : undefined}
            aria-expanded="false"
            aria-label={written ? `Go on with your comment: ${written}` : undefined}
            onClick={bar.start}
          >
            <Icon name="pencil" />
            <span dir="auto">{written || props.asks}</span>
          </button>
        )}
        {reads && (
          <button
            type="button"
            ref={opener}
            className="bare box-write"
            data-reads=""
            aria-expanded="false"
            onClick={props.look}
          >
            <Icon name="comment" />
            <span>What you said here</span>
            <b>
              {held}
              <span className="sr-only">{held === 1 ? " comment" : " comments"}</span>
            </b>
          </button>
        )}
        <Keys keys={keys} />
      </div>
    </section>
  );
}
