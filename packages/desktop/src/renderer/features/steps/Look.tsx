/**
 * Look: the same seconds in two or three looks, playing together, each with four of its pictures and
 * their seconds. He chooses one, and may then take its movement, letters or colours from another.
 */
import { LOOK_PARTS, type LookMix, type LookPart, type SheetAnswer, stamp } from "@framevise/spec";
import { type CSSProperties, useRef, useState } from "react";
import { useStanding } from "../../shared/player/use-transport.ts";
import type { Source } from "../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { Button, Choose, Play, Tag } from "../../shared/ui/index.ts";
import { goesInto, letterOf, mixSays } from "./mix.ts";
import { question } from "./model.ts";
import { Doubt, type JudgeProps, Side, Unsure, useShown } from "./Side.tsx";
import { TALL } from "./Stage.tsx";
import { type Item, isClip, itemsOf, ratioOf, useClips } from "./use-clips.tsx";

/** How many pictures of each video stand beside it. */
const FRAMES = 4;

export function Look(props: JudgeProps) {
  const { step, pen, row, draft, update } = props;
  const of = useShown(props);
  const { sheet, round, decision, source, files, answers, pick, onPick, notes } = of;
  const items = itemsOf(answers, files, round);
  const clips = useClips({
    ...{ step, round, items, source, pen, notes },
    inView: () => true,
    first: pick,
    chosen: pick,
  });
  const playing = useStanding(clips.group, (p) => p.playing);
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const mix = decision ? decision.mix : draft.mix;
  const before = row.earlier?.at(-1)?.shown?.sheet.answers;
  const fresh = (one: SheetAnswer) =>
    before !== undefined && !before.some(({ id, title }) => id === one.id && title === one.title);
  const tall = ratioOf(items[0]) < TALL;
  const many = answers.length === 2 ? "both videos" : "all videos";

  return (
    <main className="step-page two looking">
      <Side page={props} of={of} heading={question(step, sheet)}>
        <Doubt text={sheet.weak} />
        {sheet.alsoMoment && (
          <p className="judge-line">Your pick settles two things: the look, and the big moment.</p>
        )}
        {answers.length > 1 && (
          <Mix
            key={round}
            {...{ answers, items, source, pick, mix }}
            onMix={decision ? undefined : (next) => update((d) => ({ ...d, mix: next }))}
          />
        )}
        {pen.write && (
          <p className="style-more">Something else? Stop a video, point at it, and write.</p>
        )}
      </Side>
      <section className="watch styles" tabIndex={-1} aria-label="The looks">
        <ul
          ref={list}
          className="style-list"
          data-tall={tall ? "" : undefined}
          style={{ "--ratio": ratioOf(items[0]), "--n": answers.length } as CSSProperties}
        >
          {items.map((item) => {
            const at = answers.findIndex(({ id }) => id === item.key);
            const answer = answers[at] as SheetAnswer;
            const letter = letterOf(at);
            const seconds = item.media?.seconds;
            const given = goesInto(answers, pick, mix, at);
            return (
              <li
                key={item.key}
                className="style-row"
                data-answer={item.key}
                data-picked={pick === item.key ? "" : undefined}
              >
                <div className="style-video">
                  {clips.picture(
                    item,
                    <>
                      {isClip(item) && (
                        <Play
                          className="style-play"
                          name={many}
                          playing={playing}
                          large={!playing}
                          disabled={!clips.ready}
                          onClick={() => clips.group.toggle()}
                        />
                      )}
                      {isClip(item) && seconds !== undefined && !playing && (
                        <span className="style-length">
                          <Tag>{`Video, ${Math.round(seconds)} seconds`}</Tag>
                        </span>
                      )}
                      {given && (
                        <span className="style-given">
                          <Tag tone="owner" icon="done">
                            {given}
                          </Tag>
                        </span>
                      )}
                    </>,
                  )}
                </div>
                <div className="style-side">
                  <div className="style-head">
                    <h2 dir="auto">
                      <span className="style-letter">{letter}</span>
                      {answer.title}
                    </h2>
                    <Choose
                      id={pickId(item.key)}
                      name={answer.title}
                      word={`Choose ${letter}`}
                      chosen={pick === item.key}
                      keys={String(at + 1)}
                      onChoose={onPick && (() => onPick(item.key))}
                    />
                  </div>
                  {fresh(answer) && (
                    <p className="style-mark">
                      <Tag tone="agent">New</Tag>
                    </p>
                  )}
                  {answer.line && (
                    <p className="style-line" dir="auto">
                      {answer.line}
                    </p>
                  )}
                  {answer.suggested && <p className="style-mark">Suggested</p>}
                  <Unsure of={answer.weak} />
                  {isClip(item) && seconds !== undefined && (
                    <ul className="style-frames" aria-label={`Pictures of ${answer.title}`}>
                      {secondsOf(seconds).map(({ second, said }) => (
                        <li key={second}>
                          <Button
                            className="bare style-frame"
                            aria-label={`${answer.title} at ${said}`}
                            disabled={!clips.ready}
                            onClick={() => {
                              clips.group.pause();
                              clips.group.go(Math.floor(second * clips.group.rate()));
                              clips.hear(item.key);
                            }}
                          >
                            <Still {...{ item, source, second }} />
                            <span aria-hidden="true">{said}</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

/** Four seconds that are spread over it, the last one just before its end. */
export const secondsOf = (length: number) =>
  Array.from({ length: FRAMES }, (_, i) => {
    const whole = (length * (i + 1)) / FRAMES;
    return {
      second: Math.round(Math.min(whole, length - 0.1) * 100) / 100,
      // Under a second apart, the clock alone would say the same twice.
      said: length < FRAMES ? `${whole.toFixed(1)} s` : stamp(whole),
    };
  });

/** One picture of a video, at its second; a look that is a picture is that picture. */
function Still({ item, source, second }: { item: Item; source: Source; second: number }) {
  const url = source.client.mediaUrl(source.film, item.path, source.revision);
  return isClip(item) ? (
    <video
      src={`${url}#t=${second}`}
      crossOrigin="anonymous"
      muted
      preload="metadata"
      tabIndex={-1}
      aria-hidden="true"
    />
  ) : (
    <img src={url} crossOrigin="anonymous" alt="" />
  );
}

const PARTS: Record<LookPart, [name: string, says: string]> = {
  movement: ["Movement", "How things move"],
  letters: ["Letters", "The words"],
  colours: ["Colours", "The paint"],
};

/** His mix: each part from one version. It is not there until he asks for it. */
function Mix(props: {
  answers: readonly SheetAnswer[];
  items: readonly Item[];
  source: Source;
  pick: string | undefined;
  mix: LookMix | undefined;
  /** Absent once the step is answered. */
  onMix: ((mix: LookMix) => void) | undefined;
}) {
  const { answers, items, source, pick, mix, onMix } = props;
  const [asked, setAsked] = useState(false);
  const says = mixSays(answers, pick, mix);
  const open = pick !== undefined && (onMix ? asked || says !== undefined : says !== undefined);
  if (!open) {
    if (!onMix) return null;
    return (
      <div className="mix-ask">
        <Button className="mix-open" disabled={pick === undefined} onClick={() => setAsked(true)}>
          Mix them
        </Button>
        <p>
          {pick === undefined
            ? "Choose one first. Then you can use parts of the other."
            : "Use the movement, letters or colours of the other one."}
        </p>
      </div>
    );
  }
  const columns = answers.map((answer, at) => ({
    answer,
    letter: letterOf(at),
    item: items.find(({ key }) => key === answer.id),
  }));
  return (
    <section className="mix" aria-labelledby="mix">
      <h2 id="mix">Your mix</h2>
      <div className="mix-grid" style={{ "--n": answers.length } as CSSProperties}>
        <span />
        {columns.map(({ answer, letter }) => (
          <span key={answer.id} className="mix-head" aria-hidden="true">
            <span className="style-letter">{letter}</span>
            <span dir="auto">{answer.title}</span>
          </span>
        ))}
        {LOOK_PARTS.map((part) => {
          const [name, hint] = PARTS[part];
          return (
            <fieldset key={part} className="mix-row">
              <legend className="sr-only">{name}</legend>
              <span className="mix-name" aria-hidden="true">
                <strong>{name}</strong>
                <small>{hint}</small>
              </span>
              {columns.map(({ answer, item }) => (
                <button
                  key={answer.id}
                  type="button"
                  className="bare mix-one"
                  data-mix={part}
                  data-of={answer.id}
                  aria-label={`${name} from ${answer.title}`}
                  aria-pressed={(mix?.[part] ?? pick) === answer.id}
                  disabled={!onMix}
                  onClick={() => {
                    const { [part]: _, ...rest } = mix ?? {};
                    // Of his own one it needs no word.
                    onMix?.(answer.id === pick ? rest : { ...rest, [part]: answer.id });
                  }}
                >
                  <Sample {...{ part, answer, item, source }} />
                </button>
              ))}
            </fieldset>
          );
        })}
      </div>
      <p className="mix-says" role="status">
        <strong dir="auto">
          {says ?? `All of it from ${answers.find(({ id }) => id === pick)?.title}`}
        </strong>
        <span>You see the mix in the next step.</span>
      </p>
    </section>
  );
}

/** What a part of a version looks like, small: its colours, its letters, or a picture of it. */
function Sample(props: {
  part: LookPart;
  answer: SheetAnswer;
  item: Item | undefined;
  source: Source;
}) {
  const { part, answer, item, source } = props;
  if (part === "colours" && answer.colours) {
    return (
      <span className="mix-colours">
        {answer.colours.map((colour) => (
          <span key={colour} style={{ background: colour }} />
        ))}
      </span>
    );
  }
  if (part === "letters" && answer.letters) {
    return (
      <img
        style={{ background: answer.colours?.[0] }}
        src={source.client.mediaUrl(source.film, answer.letters, source.revision)}
        crossOrigin="anonymous"
        alt=""
      />
    );
  }
  return item ? <Still {...{ item, source }} second={(item.media?.seconds ?? 0) / 2} /> : null;
}
