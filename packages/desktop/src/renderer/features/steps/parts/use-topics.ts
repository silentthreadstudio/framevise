/** The list of what a comment can be about, for a clip on screen. */

import type { NotePart, StepId } from "@framevise/spec";
import { useState } from "react";
import type { TimelineState } from "../../../shared/engine/use-timeline.ts";
import type { Group } from "../../../shared/player/group.ts";
import { type Scene, sceneAt } from "../../../shared/player/scenes.ts";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { Mark, Update } from "../../../shared/review/draft.ts";
import { nameOf } from "../model.ts";
import { type Clips, type Item, isClip } from "../use-clips.tsx";
import type { Pen } from "../use-pen.ts";
import { aimAt, canMark, soundOf, type Topic, type Topics, topicOf } from "./topic.ts";

/** What of it can be heard by itself: only what the clip on screen has. */
function soundsOf(lanes: TimelineState | undefined, item: Item): NotePart[] {
  const known = typeof lanes === "object" && "timeline" in lanes ? lanes.timeline.lanes : undefined;
  if (known) return known.map(({ part }) => part);
  return item.media?.sound === false ? [] : ["sound"];
}

/** A scene as a comment has it: it ends where the clip ends, at the latest. */
export const spanOf = ({ name, from, dur }: Scene, group: Group) => ({
  name,
  range: [from, Math.min(from + dur, group.current().frames / group.rate() || from + dur)] as const,
});

export function useTopics(of: {
  /** Absent where he cannot write. */
  item: Item | undefined;
  step: StepId;
  clips: Clips;
  lanes: TimelineState | undefined;
  /** The comment on this step that is open. */
  writing: Mark | undefined;
  update: Update;
  pen: Pen;
  names: Pick<Topics, "whole" | "one" | "moment">;
  scenes?: readonly Scene[] | undefined;
}) {
  const { item, step, clips, lanes, writing, update, pen, names, scenes = [] } = of;
  /** What he chose last and the words that were there: until he writes on, it says how to mark. */
  const [chosen, setChosen] = useState<{ topic: Topic; text: string }>();
  const began = useStanding(clips.group, ({ wanted, playing }) => playing || wanted > 0);
  const there = writing?.time ?? writing?.range?.[0];
  /** The scene he is in, or the one his words are in. */
  const sceneId = useStanding(clips.group, ({ wanted, frames }) =>
    frames > 0 ? sceneAt(scenes, there ?? wanted / clips.group.rate())?.id : undefined,
  );
  if (!item) return { topics: undefined, asks: undefined };
  const scene = scenes.find(({ id }) => id === sceneId);
  const clip = isClip(item);
  const sounds = clip ? soundsOf(lanes, item) : [];
  const topics: Topics = {
    ...names,
    ...(clip ? {} : { moment: undefined }),
    // Of several side by side it is all of one, until he has gone into it.
    begins: names.one && !(clip && began) ? "one" : clip && clips.untouched ? "whole" : undefined,
    scene: clip && scene ? spanOf(scene, clips.group) : undefined,
    things: clip ? ["picture", ...sounds] : [],
    onPick: (choice) => {
      setChosen({ topic: choice, text: writing?.text ?? "" });
      clips.wake();
      clips.group.pause();
      const about = aimAt(choice, {
        ...{ mark: writing, step, at: clips.about(item).at },
        time: Math.max(0, clips.group.seconds(item.key) ?? 0),
        nameAt: (time) => nameOf(item.answer && item.title, time),
        scene: topics.scene,
      });
      // He sees and hears what it is about.
      const start = about.time ?? about.range?.[0];
      if (start !== undefined) pen.goTo.current?.(start);
      if (writing) {
        update((d) =>
          d.writing ? { ...d, writing: { ...about, key: d.writing.key, text: d.writing.text } } : d,
        );
      } else pen.write?.(about);
    },
  };
  const lane = soundOf(writing);
  const topic = topicOf(writing);
  const says = canMark(writing) && chosen?.topic === topic && chosen.text === (writing?.text ?? "");
  return {
    topics,
    asks: {
      sound: lane && { lane, says },
      picture: says && (topic === "picture" || (topic === "one" && !clip)),
    },
  };
}
