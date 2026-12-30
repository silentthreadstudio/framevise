import type { StepId } from "@framevise/spec";
import type { Draft } from "../../../shared/review/draft.ts";

/** Makes the words that he writes be about all that the step shows, and leaves him to write on. */
export function widen(update: (change: (draft: Draft) => Draft) => void, step: StepId) {
  update(({ writing, ...d }) =>
    writing ? { ...d, writing: { key: writing.key, at: { step }, text: writing.text } } : d,
  );
  document.querySelector<HTMLElement>(".bar-write")?.focus();
}
