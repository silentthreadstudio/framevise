/**
 * The box, closed, at the bottom right: where he writes a comment, and the step's yes. While the team
 * works it says who does what; after an answer of the Director, what came of his comments.
 */
import type { RoomFilmResponse, StepId } from "@framevise/spec";
import { type RefObject, useEffect, useState } from "react";
import { whoLines } from "../../../app/who.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { type State, teamHas } from "../comments.ts";
import type { BarState } from "../use-pen.ts";
import { Keys } from "./Keys.tsx";
import type { Main } from "./StepBar.tsx";

/** How often the minutes are counted again. */
const COUNT_MS = 20_000;

export function Box(props: {
  bar: BarState | undefined;
  detail: RoomFilmResponse;
  step: StepId;
  keys: readonly Main[];
  opener: RefObject<HTMLButtonElement | null>;
  /** What came of his comments, not yet looked at. */
  news: string | undefined;
  sent: { state: State; words: string } | undefined;
  trouble: string | undefined;
  alert: boolean;
  /** He looks back: nothing to write. */
  back: boolean;
  /** How many comments are only here. */
  unsent: number;
  /** The words still in the field. */
  written: string;
  /** How many comments the step has, of every round. */
  held: number;
  look(): void;
}) {
  const { bar, detail, step, keys, opener, news, sent, trouble, back, unsent, written } = props;
  return (
    <section className="box" aria-label="Your comments and your answer">
      {trouble && (
        <p className="box-trouble" role={props.alert ? "alert" : "status"}>
          {trouble}
        </p>
      )}
      {teamHas(detail, step) && !back && <AtWork detail={detail} />}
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
          <span dir="auto">{written || "Write a comment"}</span>
        </button>
      )}
      {back && props.held > 0 && (
        <button type="button" ref={opener} className="bare box-write" onClick={props.look}>
          <Icon name="pencil" />
          <span>See your comments</span>
        </button>
      )}
      {back && <p className="box-quiet">Nothing changes here.</p>}
      <Keys keys={keys} />
    </section>
  );
}

/** Who does what, in one line, with a small movement that stays still where he asks for that. */
function AtWork({ detail }: { detail: RoomFilmResponse }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), COUNT_MS);
    return () => clearInterval(timer);
  }, []);
  const { stage, work, who, jobs } = detail;
  const { state, bold, line } = whoLines(
    { stage, gate: null, away: work?.away, job: jobs[0] ?? null, ...(who ? { who } : {}) },
    detail,
    now,
  );
  const at = state === "working";
  return (
    <p className="box-work" data-still={at ? undefined : ""}>
      <span className="work-bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span>
        <strong dir="auto">{bold}</strong>
        <small dir="auto">{line}</small>
      </span>
    </p>
  );
}
