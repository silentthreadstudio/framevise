/**
 * Look: the same seconds in two or three looks, all of them playing, each over its letters and its
 * colours. A press takes one; opened large, its neighbours stay at both sides.
 */
import type { SheetAnswer } from "@framevise/spec";
import { type CSSProperties, useState } from "react";
import type { Source } from "../../shared/review/Files.tsx";
import { Button, Icon } from "../../shared/ui/index.ts";
import { question } from "./model.ts";
import { Doubt, type JudgeProps, Side, Unsure, useShown, Versions } from "./Side.tsx";
import { TALL } from "./Stage.tsx";
import { Track } from "./Track.tsx";
import { itemsOf, ratioOf, useClips } from "./use-clips.tsx";

export function Look(props: JudgeProps) {
  const { step, pen } = props;
  const of = useShown(props);
  const { sheet, round, source, files, answers, pick, onPick, notes } = of;
  const [large, setLarge] = useState<string>();
  const items = itemsOf(answers, files, round);
  /** What is large is what a yes takes, so that "this one" is never another one. */
  const show = (id: string) => {
    if (large !== undefined) setLarge(id);
    onPick?.(id);
  };
  const open = (id: string) => {
    setLarge(id);
    onPick?.(id);
  };
  const clips = useClips({
    ...{ step, round, items, source, pen, notes },
    inView: () => true,
    first: large ?? pick,
    chosen: large ?? pick,
    onPress: ({ key }) => show(key),
    onSeek: ({ key }) => show(key),
    onKey: ({ key }) => {
      if (key !== "Escape" || large === undefined) return false;
      setLarge(undefined);
      return true;
    },
  });
  const at = answers.findIndex(({ id }) => id === large);
  const one = answers[at];
  const beside = (by: number) => answers[(at + by + answers.length) % answers.length];
  const many = answers.length === 2 ? "Both" : "All three";
  const tall = ratioOf(items[0]) < TALL;
  const told = answers.some(({ colours, letters }) => colours || letters);
  const place = (id: string) => {
    if (!one) return undefined;
    if (id === large) return "now";
    return beside(1)?.id === id ? "next" : "before";
  };

  return (
    <main className="step-page two">
      <Side
        page={props}
        of={of}
        heading={question(step, sheet)}
        instead={
          one && (
            <>
              <Button className="judge-back" onClick={() => setLarge(undefined)}>
                <Icon name="left" />
                {many}
              </Button>
              <h1 dir="auto">{one.title}</h1>
              <p className="judge-line" dir="auto">
                {one.line}
              </p>
              <Unsure of={one.weak} />
              {one.colours && (
                <>
                  <h2>Colours</h2>
                  <Colours of={one.colours} />
                </>
              )}
              {one.letters && (
                <>
                  <h2>Letters</h2>
                  <Letters of={one} source={source} />
                </>
              )}
            </>
          )
        }
      >
        <Versions answers={answers} picked={pick} onPick={onPick} />
        <Doubt text={sheet.weak} />
        {sheet.alsoMoment && (
          <p className="judge-line">Your pick settles two things: the look, and the big moment.</p>
        )}
      </Side>
      <section className="watch judged" tabIndex={-1} aria-label="The looks">
        <ul
          className="looks"
          data-tall={tall ? "" : undefined}
          data-told={told ? "" : undefined}
          data-large={one ? "" : undefined}
          style={{ "--ratio": ratioOf(items[0]), "--n": answers.length } as CSSProperties}
        >
          {items.map((item, i) => {
            const answer = answers.find(({ id }) => id === item.key) as SheetAnswer;
            const says = answer.colours || answer.letters;
            const number = (
              <span className="look-number" aria-hidden="true">
                {i + 1}
              </span>
            );
            const key = (
              <Button
                className="look-large"
                title={`${answer.title}, large`}
                aria-label={`Open ${answer.title} large`}
                onClick={() => open(item.key)}
              >
                <Icon name="large" />
              </Button>
            );
            return (
              <li
                key={item.key}
                data-answer={item.key}
                data-picked={pick === item.key ? "" : undefined}
                data-place={place(item.key)}
              >
                {clips.picture(item)}
                {says ? (
                  <div className={tall ? undefined : "look-side"}>
                    {!tall && (
                      <p className="look-name" aria-hidden="true">
                        {number}
                        {answer.title}
                      </p>
                    )}
                    <div className="look-told">
                      {answer.letters && <Letters of={answer} source={source} />}
                      {answer.colours && <Colours of={answer.colours} />}
                      {tall && number}
                      {key}
                    </div>
                  </div>
                ) : (
                  <>
                    {number}
                    {key}
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {one && answers.length > 1 && (
          <div className="look-keys">
            <Button
              className="look-key"
              aria-label="Look before"
              onClick={() => open(beside(-1)?.id ?? one.id)}
            >
              <Icon name="left" />
            </Button>
            <Button
              className="look-key"
              aria-label="Next look"
              onClick={() => open(beside(1)?.id ?? one.id)}
            >
              <Icon name="right" />
            </Button>
          </div>
        )}
        {clips.moving && (
          <Track
            clips={clips}
            source={source}
            item={clips.heard ?? items[0]}
            plays={`Play ${many.toLowerCase()}`}
          />
        )}
      </section>
    </main>
  );
}

const Colours = ({ of }: { of: readonly string[] }) => (
  <div className="look-colours" role="img" aria-label={`Colours: ${of.join(", ")}`}>
    {of.map((colour) => (
      <span key={colour} style={{ background: colour }} title={colour} />
    ))}
  </div>
);

/** On the look's own ground, where the picture is of another shape than its place. */
const Letters = ({ of, source }: { of: SheetAnswer; source: Source }) =>
  of.letters ? (
    <img
      className="look-letters"
      style={{ background: of.colours?.[0] }}
      src={source.client.mediaUrl(source.film, of.letters, source.revision)}
      crossOrigin="anonymous"
      alt={`The letters of ${of.title}`}
    />
  ) : null;
