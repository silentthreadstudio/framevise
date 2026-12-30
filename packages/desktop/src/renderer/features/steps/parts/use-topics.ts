/** The list of what a comment can be about, for a clip on screen. */

import type { NotePart, StepId } from "@framevise/spec";
import { useState } from "react";
import type { TimelineState } from "../../../shared/engine/use-timeline.ts";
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
}) {
  const { item, step, clips, lanes, writing, update, pen, names } = of;
  /** What he chose last and the words that were there: until he writes on, it says how to mark. */
  const [chosen, setChosen] = useState<{ topic: Topic; text: string }>();
  const began = useStanding(clips.group, ({ wanted, playing }) => playing || wanted > 0);
  if (!item) return { topics: undefined, asks: undefined };
  const clip = isClip(item);
  const sounds = clip ? soundsOf(lanes, item) : [];
  const topics: Topics = {
    ...names,
    ...(clip ? {} : { moment: undefined }),
    // Of several side by side it is all of one, until he has gone into it.
    begins: names.one && !(clip && began) ? "one" : undefined,
    things: clip ? ["picture", ...sounds] : [],
    onPick: (choice) => {
      setChosen({ topic: choice, text: writing?.text ?? "" });
      clips.wake();
      clips.group.pause();
      const about = aimAt(choice, {
        ...{ mark: writing, step, at: clips.about(item).at },
        time: Math.max(0, clips.group.seconds(item.key) ?? 0),
        nameAt: (time) => nameOf(item.answer && item.title, time),
      });
      // He sees and hears what it is about.
      if (about.time !== undefined) pen.goTo.current?.(about.time);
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
