/** What stands over the words of a page: the way to the answer, trouble, and that he answered. */
import { STEP_NAMES, type StepId } from "@framevise/spec";
import type { ReactNode } from "react";
import { Onward, type StepViewProps, Told } from "../Around.tsx";
import { useLookedBack } from "../LookedBack.tsx";
import { Said } from "../Said.tsx";
import type { Of } from "./shown.ts";

export const SkipToAnswer = () => (
  <button
    type="button"
    className="step-skip"
    onClick={() => document.querySelector<HTMLElement>(".box button, .side textarea")?.focus()}
  >
    Go to your answer
  </button>
);

export function Head(props: {
  page: StepViewProps & { back: { to: StepId; go(): void } | undefined };
  of?: Of | undefined;
  /** Says how he answered, where the step does not. */
  said?: boolean;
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
        <Said decision={of.decision} picked={of.picked}>
          <Onward {...page} sheet={of.sheet} verdict={of.decision.verdict} />
        </Said>
      )}
      {!page.back && children}
    </>
  );
}
