/**
 * The big moment: one or two versions of the same seconds, as large as they can be, playing to the
 * picture together. He hears one and hears the other with a press, and writes on a second or a place.
 */
import type { CSSProperties } from "react";
import { Icon } from "../../shared/ui/index.ts";
import { BigPlay } from "./BigPlay.tsx";
import { question } from "./model.ts";
import { Doubt, type JudgeProps, Side, useShown, Versions } from "./Side.tsx";
import { TALL } from "./Stage.tsx";
import { Track } from "./Track.tsx";
import { type Clips, type Item, itemsOf, ratioOf, useClips } from "./use-clips.tsx";

export function Moment(props: JudgeProps) {
  const { step, pen } = props;
  const of = useShown(props);
  const { sheet, round, source, files, answers, pick, onPick, notes } = of;
  const items = itemsOf(answers, files, round);
  const several = answers.length > 1;
  const clips = useClips({
    ...{ step, round, items, source, pen, notes },
    inView: () => true,
    first: pick,
    chosen: pick,
    onPress: several && onPick ? ({ key }) => take(key) : undefined,
  });
  /** The one he picks is the one he hears. */
  const take = (id: string) => {
    onPick?.(id);
    clips.hear(id);
  };
  return (
    <main className="step-page two">
      <Side page={props} of={of} heading={sheet.title ?? question(step, sheet)}>
        {sheet.title && sheet.ask && <p className="judge-ask">{sheet.ask}</p>}
        <Versions
          answers={answers}
          picked={several ? pick : undefined}
          onPick={several && onPick ? take : undefined}
        />
        <Doubt text={sheet.weak} />
      </Side>
      <section
        className="watch judged"
        tabIndex={-1}
        aria-label="The big moment"
        style={{ "--ratio": ratioOf(items[0]), "--n": items.length } as CSSProperties}
      >
        <ul className="looks moments" data-tall={ratioOf(items[0]) < TALL ? "" : undefined}>
          {items.map((item, i) => (
            <li
              key={item.key}
              data-answer={item.key}
              data-picked={several && pick === item.key ? "" : undefined}
            >
              {clips.picture(item)}
              {!several && <BigPlay clips={clips} name="the big moment" />}
              {several && (
                <>
                  <span className="look-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <Hear clips={clips} item={item} />
                </>
              )}
            </li>
          ))}
        </ul>
        <Track
          clips={clips}
          source={source}
          item={clips.heard ?? items[0]}
          plays={several ? "Play both" : "Play"}
        />
      </section>
    </main>
  );
}

/** Which one he hears. A clip without sound says so. */
export function Hear({ clips, item }: { clips: Clips; item: Item }) {
  const mine = clips.heard?.key === item.key;
  const none = item.media?.sound === false;
  return (
    <button
      type="button"
      className="hear"
      aria-pressed={mine}
      disabled={none}
      title={mine ? "Press for silence" : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => clips.onHear(item)}
    >
      <Icon name={mine ? "sound" : "muted"} />
      {none ? "No sound" : mine ? "You hear this" : "Hear this"}
      <span className="sr-only">, {item.title}</span>
    </button>
  );
}
