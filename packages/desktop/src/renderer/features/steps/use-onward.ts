/**
 * The page goes on by itself: after his yes to the next step, where the team is at work by then, and
 * from the step before to one that becomes ready. It never leaves while he writes.
 */
import { type RoomFilmResponse, STEP_IDS, StepId } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { nextStep, type Standing, standing } from "./model.ts";

/** How long his answer, or the step he looks at, is still there to be read. */
const READ_MS = 1_200;

/** Where the film was when it was last looked at. */
export interface Was {
  stage: string | null;
  turn: Standing["turn"] | undefined;
}

export const wasAt = (detail: RoomFilmResponse, gateId: string): Was => ({
  stage: detail.stage,
  turn: standing(detail, gateId)?.turn,
});

/**
 * The step to go to from `step`: once it has its yes before his eyes, or once the one after it
 * becomes ready. A step he went back to by himself stays.
 */
export function onwardFrom(
  { step, detail, writing }: { step: StepId; detail: RoomFilmResponse; writing: boolean },
  was: Was,
  now: Was,
): StepId | undefined {
  const to = StepId.safeParse(now.stage).data;
  if (!to || STEP_IDS.indexOf(to) <= STEP_IDS.indexOf(step)) return undefined;
  if (was.stage === step) return to;
  const sheet = detail.gates.find(({ gate }) => gate.stage === step)?.submission?.shown?.sheet;
  const ready = was.turn === "team" && now.turn === "elsewhere";
  return ready && !writing && nextStep(step, sheet) === to ? to : undefined;
}

export function useOnward(props: {
  gateId: string;
  step: StepId;
  /** As the engine has it now, also while he writes. */
  detail: RoomFilmResponse;
  writing: boolean;
  onOpen(gateId: string): void;
}): void {
  const { gateId, step, detail, writing } = props;
  const last = useRef(wasAt(detail, gateId));
  const [to, setTo] = useState<StepId>();
  useEffect(() => {
    const was = last.current;
    last.current = wasAt(detail, gateId);
    const next = onwardFrom({ step, detail, writing }, was, last.current);
    if (next) setTo(next);
  });
  const open = useRef(props.onOpen);
  open.current = props.onOpen;
  useEffect(() => {
    if (!to || writing) return;
    const timer = setTimeout(() => open.current(`${detail.film}.${to}`), READ_MS);
    return () => clearTimeout(timer);
  }, [to, writing, detail.film]);
}
