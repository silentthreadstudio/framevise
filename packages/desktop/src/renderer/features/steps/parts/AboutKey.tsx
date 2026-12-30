/** One button that says what a comment is about, and opens the list of what else it can be. */
import { type ReactNode, useEffect, useRef } from "react";
import type { Mark } from "../../../shared/review/draft.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { second } from "../../../shared/words.ts";
import { useMenu } from "./Menu.tsx";
import { type Choice, THINGS, type Topics, topicOf, topicWords } from "./topic.ts";

type IconName = Parameters<typeof Icon>[0]["name"];

const ICONS: Record<Choice, IconName> = {
  ...{ whole: "wide", one: "film", moment: "moment", scene: "film", picture: "picture" },
  ...{ voice: "voice", music: "song", effects: "pulse", sound: "sound" },
};

export function AboutKey(props: {
  topics: Topics;
  writing: Mark | undefined;
  /** The second on screen as it runs, while the comment goes with it. */
  live: ReactNode;
}) {
  const { topics, writing, live } = props;
  const { open, setOpen, box, button, shut, steer } = useMenu();
  const now = topicOf(writing, topics);
  const [name, place] = topicWords(writing, topics);
  const time = live ?? (writing?.time === undefined ? undefined : place);
  const picked = useRef<"keys" | "hand">(undefined);
  useEffect(() => {
    if (open || !picked.current) return;
    const byKeys = picked.current === "keys";
    picked.current = undefined;
    // He goes on in the field; by keys the picture he chose is next, to mark a part of it.
    const next = (byKeys && document.querySelector<HTMLElement>("button.frame-asks")) || null;
    (next ?? document.querySelector<HTMLElement>(".bar-write"))?.focus({ preventScroll: true });
  }, [open]);

  const row = (choice: Choice, title: ReactNode, says?: string) => (
    <button
      key={choice}
      type="button"
      role="menuitemradio"
      aria-checked={now === choice}
      className="bare about-one"
      onClick={(event) => {
        picked.current = event.detail === 0 ? "keys" : "hand";
        shut();
        topics.onPick(choice);
      }}
    >
      <Icon name={ICONS[choice]} />
      <span>
        <b dir="auto">{title}</b>
        {says && <small>{says}</small>}
      </span>
      {now === choice && <Icon name="done" />}
    </button>
  );
  const { whole, one, moment, scene, things } = topics;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows of the menu in it
    <div className="topic-of" ref={box} onKeyDown={steer}>
      {open && (
        <div className="float topic-list" role="menu" aria-label="What is it about?">
          <p aria-hidden="true">What is it about?</p>
          {row("whole", whole.name, whole.says)}
          {one && row("one", one.name, one.says)}
          {moment &&
            row(
              "moment",
              <>
                {moment}
                {time && <>, {time}</>}
              </>,
              "All you see and hear there",
            )}
          {scene &&
            row(
              "scene",
              `The scene ${scene.name}`,
              `${second(scene.range[0])} to ${second(scene.range[1])}`,
            )}
          {things.length > 0 && (
            <>
              <hr />
              <p>Only one thing{time ? <> at {time}</> : " there"}</p>
              {things.map((thing) => row(thing, THINGS[thing]))}
            </>
          )}
        </div>
      )}
      <button
        ref={button}
        type="button"
        className="bare topic-key"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Say what your comment is about"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        <span className="sr-only">Your comment is about: </span>
        <b dir="auto">
          {name}
          {(live ?? place) && <>, {live ?? place}</>}
        </b>
        <Icon name={open ? "down" : "up"} />
      </button>
    </div>
  );
}
