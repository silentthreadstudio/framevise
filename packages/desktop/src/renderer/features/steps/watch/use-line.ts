/** What he does on the line of time with a comment: he marks a part of the sound, or takes a scene. */
import type { SoundLane, StepId } from "@framevise/spec";
import { useEffect } from "react";
import type { Scene } from "../../../shared/player/scenes.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { type Mark, type Update, begin as writeOn } from "../../../shared/review/draft.ts";
import { aboutScene } from "../parts/topic.ts";
import { spanOf } from "../parts/use-topics.ts";
import type { Clips, Item } from "../use-clips.tsx";
import type { Pen } from "../use-pen.ts";

export function useLine(of: {
  step: StepId;
  clips: Clips;
  item: Item | undefined;
  scenes: readonly Scene[];
  pen: Pen;
  update: Update;
  /** The comment on this step that is open. */
  writing: Mark | undefined;
  /** He can write here. */
  marks: boolean;
  /** Something else plays in the place of the clip. */
  off?: boolean;
}) {
  const { step, clips, item, scenes, pen, update, writing: open, marks, off } = of;
  /** On a part of the sound: words that are there already are now about it. */
  const onStretch = (part: SoundLane, range: readonly [number, number]) => {
    const place = { at: { step }, part, range };
    if (open) {
      update((d) =>
        d.writing ? { ...d, writing: { ...place, key: d.writing.key, text: d.writing.text } } : d,
      );
    } else pen.write?.(place);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".bar-write")?.focus());
  };
  // A press on a scene is about all of it, until he has words or goes to another place.
  const sceneOpen = open?.range && !open.part && open.on ? open : undefined;
  const aboutId =
    sceneOpen &&
    scenes.find(({ from }) => Math.abs(from - (sceneOpen.range?.[0] ?? -1)) < 0.02)?.id;
  const onScene = (scene: Scene) => {
    if (!marks || !item || off || pen.adding) return;
    if (open && (open.text.trim() || open.also || open.region)) return;
    const { at } = clips.about(item);
    update((d) => writeOn(d, aboutScene(at, spanOf(scene, clips.group)), true));
  };
  const starts = sceneOpen && !sceneOpen.text.trim() ? sceneOpen.range?.[0] : undefined;
  const left = useStanding(
    clips.group,
    ({ playing, wanted }) =>
      starts !== undefined && (playing || wanted !== Math.ceil(starts * clips.group.rate() - 1e-6)),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: as he goes away from it
  useEffect(() => {
    if (left && item) update((d) => writeOn(d, clips.about(item), true));
  }, [left]);
  return { onStretch, onScene, aboutId };
}
