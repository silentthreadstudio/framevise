/** What a comment is about: the whole, the moment, or one thing of it. The words and the rules. */
import type { NoteAt, NotePart, SoundLane, StepId } from "@framevise/spec";
import type { About, Mark } from "../../../shared/review/draft.ts";
import { second } from "../../../shared/words.ts";

/** `one` is the version on screen from start to end, `stretch` a part of its time without a name. */
export type Topic = "whole" | "one" | "moment" | "scene" | "area" | "stretch" | NotePart;
/** What he can choose from the list; the others he marks on the page. */
export type Choice = Exclude<Topic, "area" | "stretch">;

export const THINGS: Record<NotePart, string> = {
  picture: "The picture",
  voice: "The voice",
  music: "The music",
  effects: "The effects",
  sound: "The sound",
};

/** Under the whole of it. */
export const GENERAL = "In general, no place";

export interface Named {
  name: string;
  says: string;
}

/** What there is to choose on this step, in its own words. */
export interface Topics {
  whole: Named;
  one?: Named | undefined;
  /** "This moment"; absent for a picture, which has none. */
  moment?: string | undefined;
  /** What he would write on now, where that is not this moment. */
  begins?: "one" | "whole" | undefined;
  /** The named scene he is in: its name and its seconds. */
  scene?: { name: string; range: readonly [number, number] } | undefined;
  /** The things that are seen and heard there. */
  things: readonly NotePart[];
  onPick(choice: Choice): void;
}

export function topicOf(mark: Mark | undefined, topics?: Pick<Topics, "begins">): Topic {
  if (!mark) return topics?.begins ?? "moment";
  if (mark.region) return "area";
  if (mark.range) return mark.part ?? (mark.on ? "scene" : "stretch");
  if (mark.time === undefined) return mark.at.answer ? "one" : "whole";
  return mark.part ?? "moment";
}

/** The button in words, in two parts: what, and where. The second is left out while it runs. */
export function topicWords(mark: Mark | undefined, topics: Topics): [string, string | undefined] {
  const topic = topicOf(mark, topics);
  if (topic === "whole") return [topics.whole.name, undefined];
  if (topic === "one") return [topics.one?.name ?? topics.whole.name, undefined];
  if (topic === "scene") return [mark?.on ?? "This part", undefined];
  const { time, range, also } = mark ?? {};
  const name =
    topic === "moment"
      ? (topics.moment ?? topics.whole.name)
      : topic === "area"
        ? "An area"
        : topic === "stretch"
          ? "This part"
          : THINGS[topic];
  if (range) return [name, `${second(range[0])} to ${second(range[1])}`];
  if (!also) return [name, time === undefined ? undefined : second(time)];
  const places = `${also.length + 1} places`;
  return mark?.part ? [name, places] : [places, undefined];
}

/** What a comment on a scene is about, from its first second to its last. */
export const aboutScene = (
  at: NoteAt,
  { name, range }: { name: string; range: readonly [number, number] },
): About => ({ at, on: `The scene ${name}`, range });

/** The same words, now about another thing. The places stay, what was marked in them does not. */
export function aimAt(
  choice: Choice,
  of: {
    mark: Mark | undefined;
    step: StepId;
    /** The version or film on screen, and the second it stands on. */
    at: NoteAt;
    time: number;
    nameAt(time?: number): string | undefined;
    scene?: Topics["scene"];
  },
): About {
  const { mark, step, at, nameAt } = of;
  const named = (time?: number) => {
    const on = nameAt(time);
    return on ? { on } : {};
  };
  if (choice === "whole") return { at: { step } };
  if (choice === "one") return { at, ...named() };
  if (choice === "scene" && of.scene) return aboutScene(at, of.scene);
  const part = choice === "moment" || choice === "scene" ? {} : { part: choice };
  // A stretch of one sound is a stretch of the other.
  if (mark?.range && choice !== "moment" && choice !== "scene" && choice !== "picture") {
    const on = mark.part ? mark.on : nameAt();
    return { at: mark.at, ...(on ? { on } : {}), range: mark.range, ...part };
  }
  const time = mark?.time ?? mark?.range?.[0] ?? of.time;
  const also = mark?.also?.map((place) => ({ time: place.time }));
  return { ...{ at, time, ...named(time) }, ...part, ...(also ? { also } : {}) };
}

/** The words are on a picture or a sound that he can now mark a part of. */
export const canMark = (mark: Mark | undefined): boolean =>
  ["one", "picture", "voice", "music", "effects", "sound"].includes(topicOf(mark)) &&
  !mark?.range &&
  !mark?.also;

/** The sound that he means and has not marked a part of. */
export const soundOf = (mark: Mark | undefined): SoundLane | undefined =>
  mark?.part && mark.part !== "picture" && !mark.range ? mark.part : undefined;
