/**
 * The ways to choose from, side by side: the one he takes has the yellow ring, and over them stands
 * what it is. Beside them, or under them, is what is inside it, picture by picture.
 */
import type { Note, SheetAnswer } from "@framevise/spec";
import { type CSSProperties, type ReactNode, useState } from "react";
import type { Update } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import type { Files } from "../files.ts";
import { letterOf } from "../mix.ts";
import { Say } from "../Say.tsx";
import { isClip, itemsOf, ratioOf, useClips } from "../use-clips.tsx";
import type { Pen } from "../use-pen.ts";
import { ClipStill } from "./ClipFace.tsx";
import { BigPlay, InFoot } from "./Player.tsx";
import { Face, looksSmall } from "./Tile.tsx";
import type { Thing } from "./things.ts";

export function Ways(props: {
  answers: readonly SheetAnswer[];
  /** The one that is chosen, or looked at. */
  at: number;
  /** His pick, once he pressed one or answered. */
  pick: string | undefined;
  onChoose(id: string): void;
  things: readonly Thing[];
  files: Files;
  round: number;
  source: Source;
  pen: Pen;
  update: Update;
  notes: readonly Note[];
  sample: string;
  say: string;
  weak: string | undefined;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onOpen(id: string): void;
  above: ReactNode;
  /** How he answered, or that he looks back. */
  answered: ReactNode;
  foot: HTMLElement | null;
}) {
  const { answers, at, pick, things, files, round, source, pen, update, onChoose } = props;
  const [told, setTold] = useState(false);
  const [loads, report] = useLoads(source.revision);
  const one = answers[at] as SheetAnswer;
  const several = answers.length > 1;
  const items = itemsOf(answers, files, round).filter(({ media }) => media !== undefined);
  const clips = useClips({
    ...{ step: "explore", round, items, pen },
    source: { ...source, loads, report },
    notes: props.notes.filter(({ where }) => !where.at?.find),
    telling: true,
    inView: () => true,
    first: one.id,
    chosen: one.id,
    onPress: several
      ? (item) => {
          if (item.key !== one.id) {
            onChoose(item.key);
            clips.hear(item.key);
          } else if (isClip(item)) clips.group.toggle();
        }
      : undefined,
    onNudge: (region) =>
      update((d) => (d.writing ? { ...d, writing: { ...d.writing, region } } : d)),
  });
  const inside = (one.from ?? []).flatMap(
    (id) => things.find((thing) => thing.id === id && !thing.gone) ?? [],
  );
  const known = items.find(({ media }) => media?.w && media.h);
  const shape = known ? ratioOf(known) : 16 / 9;
  const head = (
    <header className="topic">
      <h1 ref={props.heading} tabIndex={-1} className="topic-title" dir="auto">
        {one.title}
      </h1>
      {one.line && (
        <p className="topic-answer" dir="auto">
          {one.line}
        </p>
      )}
    </header>
  );
  return (
    <main className="spot ways">
      {props.above}
      {props.answered}
      {several && head}
      <div className="ways-row" data-one={several ? undefined : ""}>
        <ul
          className="ways-list"
          aria-label={several ? "The ways" : "The way"}
          style={{ "--n": answers.length, "--ratio": shape } as CSSProperties}
        >
          {answers.map((way, i) => {
            const item = items.find(({ key }) => key === way.id);
            const on = i === at;
            const letter = letterOf(i);
            return (
              <li key={way.id} className="way" data-answer={way.id} data-on={on ? "" : undefined}>
                <div
                  className="see-card"
                  style={{ "--ratio": item ? ratioOf(item) : shape, "--n": 1 } as CSSProperties}
                >
                  <div className="see-one" data-on="">
                    {item ? (
                      clips.picture(item)
                    ) : (
                      <p className="way-blank">The sketch comes here</p>
                    )}
                  </div>
                  {item && isClip(item) && on && <BigPlay clips={clips} name={way.title} />}
                </div>
                {several && (
                  <button
                    type="button"
                    className="bare way-name"
                    aria-pressed={on}
                    aria-keyshortcuts={String(i + 1)}
                    onClick={() => onChoose(way.id)}
                  >
                    <b dir="auto">
                      {letter}. {way.title}
                    </b>
                    <small>
                      {pick === way.id ? "Your pick" : way.suggested ? "Suggested" : ""}
                    </small>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="ways-side">
          {!several && head}
          {inside.length > 0 && (
            <section className="inside" aria-labelledby="inside">
              <h2 id="inside">What is inside</h2>
              <ol>
                {inside.map((thing, i) => {
                  const [look] = looksSmall(thing);
                  const ratio = look?.w && look.h ? look.w / look.h : 16 / 10;
                  return (
                    <li key={thing.id} style={{ "--ratio": ratio } as CSSProperties}>
                      <button
                        type="button"
                        className="bare"
                        data-thing={thing.id}
                        data-tall={ratio < 1 ? "" : undefined}
                        aria-label={`${i + 1}, ${thing.title}. ${look?.kind === "video" ? "A clip. " : ""}See it large`}
                        onClick={() => props.onOpen(thing.id)}
                      >
                        <span className="inside-face tile-face" aria-hidden="true">
                          {look?.kind === "video" ? (
                            <ClipStill
                              url={source.client.mediaUrl(source.film, look.path, thing.version)}
                              seconds={look.seconds}
                              sign
                            />
                          ) : (
                            <Face {...{ thing, source }} sample={props.sample} />
                          )}
                        </span>
                        <span dir="auto">
                          {i + 1}. {thing.title}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {one.weak && (
            <p className="topic-quiet" dir="auto">
              <strong>Not sure yet:</strong> {one.weak}
            </p>
          )}
          {props.weak && (
            <p className="topic-quiet" dir="auto">
              <strong>The Director is not sure:</strong> {props.weak}
            </p>
          )}
          {props.say && (
            <button
              type="button"
              className="bare look-more"
              aria-expanded={told}
              onClick={() => setTold(!told)}
            >
              {told ? "Show less" : "What the Director says"}
            </button>
          )}
          {told && <Say text={props.say} />}
        </div>
      </div>
      {clips.moving && <InFoot foot={props.foot} clips={clips} name={one.title} />}
    </main>
  );
}
