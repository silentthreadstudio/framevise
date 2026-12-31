/** What stands around every step: trouble, and the ways on. */
import {
  type RoomFilmResponse,
  type Sheet,
  STEP_NAMES,
  type StepId,
  type Verdict,
} from "@framevise/spec";
import { useEffect, useRef } from "react";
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

/**
 * The heading takes the keyboard: first, and again where another round starts to be read. Words that
 * he is writing keep it.
 */
export function useHeading(round: number | undefined) {
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(round);
  const take = () => {
    if (document.querySelector<HTMLTextAreaElement>(".side textarea")?.value) return;
    heading.current?.focus({ preventScroll: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens
  useEffect(take, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: for another round alone
  useEffect(() => {
    if (seen.current === round) return;
    seen.current = round;
    scrollTo(0, 0);
    take();
  }, [round]);
  return heading;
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
