/**
 * The box, closed, at the bottom right: where he writes a comment, and the step's yes. While the team
 * works it says who does what; after an answer of the Director, what came of his comments.
 */
import type { RoomFilmResponse, StepId } from "@framevise/spec";
import type { RefObject } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { type State, teamHas } from "../comments.ts";
import { CrewLines } from "../team/Crew.tsx";
import type { BarState } from "../use-pen.ts";
import { Keys } from "./Keys.tsx";
import type { Main } from "./StepBar.tsx";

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
  sent: { state: State; words: string } | undefined;
  /** A new round that waits until he looks. */
  arrived: Arrived | undefined;
  trouble: string | undefined;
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
  const { bar, detail, step, keys, opener, news, sent, trouble, back, unsent, written } = props;
  return (
    <section className="box" aria-label="You and the team">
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
          <p className="box-line" data-state={sent.state === "onit" ? "onit" : "sent"}>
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
      {back && props.held > 0 && (
        <button type="button" ref={opener} className="bare box-write" onClick={props.look}>
          <Icon name="pencil" />
          <span>What you and the team said</span>
        </button>
      )}
      {back && <p className="box-quiet">Nothing changes here.</p>}
      <Keys keys={keys} />
    </section>
  );
}
