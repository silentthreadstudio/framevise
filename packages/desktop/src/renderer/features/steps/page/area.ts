/**
 * A place in the picture, to write on: it begins in the middle, where the arrow keys move and size
 * it, and a drag on the picture marks any other. Asked again, the words stay and the place goes.
 */
import type { StepId } from "@framevise/spec";
import type { Draft, Update } from "../../../shared/review/draft.ts";
import type { Clips, Item } from "../use-clips.tsx";
import type { Pen } from "../use-pen.ts";

export function toggleArea(of: {
  clips: Clips;
  item: Item;
  draft: Draft;
  update: Update;
  pen: Pen;
}) {
  const { clips, item, draft, update, pen } = of;
  const { writing } = draft;
  if (writing?.region) {
    return update((d) => (d.writing ? { ...d, writing: { ...d.writing, region: undefined } } : d));
  }
  clips.wake();
  clips.group.pause();
  const { w = 1920, h = 1080 } = item.media ?? {};
  const region = {
    x: Math.round(w * 0.35),
    y: Math.round(h * 0.35),
    w: Math.round(w * 0.3),
    h: Math.round(h * 0.3),
  };
  const about = clips.about(item, region);
  // Words that are there already are now about this place.
  if (writing?.text.trim()) {
    update((d) =>
      d.writing ? { ...d, writing: { ...about, key: d.writing.key, text: d.writing.text } } : d,
    );
  } else pen.write?.(about);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".bar-write")?.focus());
}

/** Makes the words that he writes be about all that the step shows, and leaves him to write on. */
export function widen(update: (change: (draft: Draft) => Draft) => void, step: StepId) {
  update(({ writing, ...d }) =>
    writing ? { ...d, writing: { key: writing.key, at: { step }, text: writing.text } } : d,
  );
  document.querySelector<HTMLElement>(".bar-write")?.focus();
}
