/** What stands around every step: trouble, his earlier words, and the ways on. */
import {
  type Note,
  type RoomFilmResponse,
  type Sheet,
  STEP_IDS,
  STEP_NAMES,
  type StepId,
  type Verdict,
} from "@framevise/spec";
import { type ReactNode, useEffect, useRef } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import type { Waiter } from "../../shared/review/NextUp.tsx";
import { LoadAgain } from "../../shared/review/Notices.tsx";
import { Button, Notice } from "../../shared/ui/index.ts";
import { stepName } from "../../shared/words.ts";
import { nextStep } from "./model.ts";

type Open = (gateId: string | null) => void;

export interface StepViewProps {
  gateId: string;
  step: StepId;
  /** The film's own name. */
  title: string;
  detail: RoomFilmResponse;
  client: RoomClient;
  online: boolean;
  /** Changes when the files must be loaded again. */
  version: string;
  /** What else waits for the owner, once the films are listed. */
  waiting?: readonly Waiter[] | undefined;
  onOpen: Open;
  onRetry?: () => void;
  stale?: string;
}

/** The heading takes the keyboard: first, and again where another round starts to be read. */
export function useHeading(round: number | undefined) {
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(round);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (seen.current === round) return;
    seen.current = round;
    scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [round]);
  return heading;
}

/** What he wrote while the team works, and which of it they have. */
export function ToTheTeam({ notes, step }: { notes: readonly Note[]; step: StepId }) {
  const mine = notes.filter(
    ({ to, where }) => to === "team" && where.at?.step === step && !where.at.mark,
  );
  if (mine.length === 0) return null;
  return (
    <ul className="to-team" aria-label="Your notes to the team">
      {mine.map(({ id, text, read }) => (
        <li key={id}>
          <p dir="auto">{text}</p>
          <span data-heard={read ? "" : undefined}>{read ? "The team has it" : "Sent"}</span>
        </li>
      ))}
    </ul>
  );
}

/** What goes wrong around the page. It is there before it has words, so that they are read out. */
export function Told(props: {
  online: boolean;
  stale: string | undefined;
  failed: boolean;
  onRetry: (() => void) | undefined;
}) {
  const { online, stale, failed, onRetry } = props;
  return (
    <div className="notices" role="status">
      {!online && (
        <Notice tone="bad">framevise stopped. This page goes on by itself once it is back.</Notice>
      )}
      {online && (stale || failed) && onRetry && (
        <Notice as="div" tone="bad">
          <p>{stale ? "The page could not be read again." : "Something here did not load."}</p>
          <LoadAgain busy={false} onPress={onRetry} />
        </Notice>
      )}
    </div>
  );
}

/** What he asked for last time, to hold the new version against. */
export function Before({ note, children }: { note: string | undefined; children: ReactNode[] }) {
  if (!note && children.length === 0) return null;
  return (
    <Notice as="div" className="yours before">
      <p>
        <strong>You asked:</strong> {note}
      </p>
      {children.length > 0 && <ul>{children}</ul>}
    </Notice>
  );
}

/** What comes after an answer. */
export function Onward(props: {
  detail: RoomFilmResponse;
  step: StepId;
  waiting?: readonly Waiter[] | undefined;
  onOpen: Open;
  verdict: Verdict;
  sheet: Sheet;
}) {
  const { detail, step, sheet, waiting = [], verdict, onOpen } = props;
  const after = nextStep(step, sheet);
  // The bar leads to the next step of this film; another film is said here.
  const here = waiting.some(({ film }) => film === detail.film);
  const other = here ? undefined : waiting[0];
  return (
    <>
      {verdict === "changes" && detail.stage === step && (
        <p>The Director is changing it. The new version opens here.</p>
      )}
      {verdict === "approve" && after && [step, after].includes(detail.stage as StepId) && (
        <p>The Director goes on with {STEP_NAMES[after]}.</p>
      )}
      {other && (
        <Button onClick={() => onOpen(other.gateId)}>
          Next: {stepName(other.stage)}, {other.title}
        </Button>
      )}
    </>
  );
}

/** The other steps that were shown, to read again. */
export function LookBack(props: { gateId: string; detail: RoomFilmResponse; onOpen: Open }) {
  const { gateId, detail, onOpen } = props;
  const others = STEP_IDS.filter((id) =>
    detail.gates.some(({ gate }) => gate.stage === id && gate.gate_id !== gateId),
  );
  if (others.length === 0) return null;
  return (
    <nav className="look-back" aria-label="The other steps">
      <span className="muted">Other steps</span>
      {others.map((id) => (
        <Button key={id} variant="quiet" onClick={() => onOpen(`${detail.film}.${id}`)}>
          {STEP_NAMES[id]}
        </Button>
      ))}
    </nav>
  );
}
