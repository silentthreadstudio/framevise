/**
 * The one row over the field: at its left where the comment goes, at its right the small tools. It
 * never takes two lines: where the names have no room the tools are their signs.
 */
import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Mark } from "../../../shared/review/draft.ts";
import { AboutKey } from "./AboutKey.tsx";
import { type Action, Actions, Own } from "./Menu.tsx";
import type { Selected } from "./StepBar.tsx";
import { topicWords } from "./topic.ts";

const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

export function Over(props: {
  writing: Mark | undefined;
  /** Where it goes, in words. */
  where: string | undefined;
  thumb: ReactNode;
  selected: Selected;
  actions: readonly Action[];
}) {
  const { writing, where, thumb, selected, actions } = props;
  const row = useRef<HTMLDivElement>(null);
  // Until he writes, the second goes with the film.
  const runs =
    Boolean(selected.live) && !writing?.text.trim() && !writing?.region && !writing?.also;
  // A version or a song he takes is what it is about, wherever he looks meanwhile.
  const thing = writing?.at.idea ?? writing?.at.take;
  const topics = thing === undefined ? selected.topics : undefined;
  const seconds = writing ? writing.time !== undefined : !topics?.begins;
  const live = runs && seconds ? selected.live : undefined;
  const said = live ? "At " : upper(where ?? `on ${selected.name}`);

  const own = actions.filter((one) => "label" in one && one.whileWriting) as Extract<
    Action,
    { label: string }
  >[];
  const rest = actions.filter((one) => !own.includes(one as (typeof own)[number]));
  const wider: (typeof own)[number] | undefined = selected.onWider
    ? { id: "wider", icon: "whole", label: "All of it", onPress: selected.onWider }
    : selected.onSecond
      ? { id: "second", icon: "length", label: "This second", onPress: selected.onSecond }
      : undefined;
  const tools = [...(wider ? [wider] : []), ...own];

  const key = `${topics ? topicWords(writing, topics) : said} ${tools.map(({ label }) => label).join()} ${rest.length > 0}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are fitted anew
  useLayoutEffect(() => {
    const at = row.current;
    if (!at) return;
    const fit = () => {
      delete at.dataset.tight;
      const place = at.querySelector<HTMLElement>(".over-place b, .topic-key b");
      const over =
        at.scrollWidth > at.clientWidth || (place && place.scrollWidth > place.clientWidth);
      if (over) at.dataset.tight = "";
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(at);
    return () => watch.disconnect();
  }, [key]);

  return (
    <div ref={row} className="over">
      {topics ? (
        <AboutKey {...{ topics, writing, live }} />
      ) : (
        <p className="over-place" data-live={live ? "" : undefined} title={live ? undefined : said}>
          {thumb}
          <b dir="auto">
            {said}
            {live}
          </b>
        </p>
      )}
      {tools.map((one) => (
        <Own key={one.id} action={one} />
      ))}
      {rest.length > 0 && <Actions actions={rest} />}
    </div>
  );
}
