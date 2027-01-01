/**
 * One topic of the canvas: what the team wanted to know, what it knows so far, and under it all that
 * was found for it. A question of the team is never put to him; the rare one that only he can answer
 * is, and it says why it is asked.
 */
import type { FindMark, RoomFilmResponse, RoomHelper } from "@framevise/spec";
import type { CSSProperties, ReactNode } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { CrewStage } from "../team/Crew.tsx";
import { memberOf } from "../team/team.ts";
import { nobodyWorks, type Told } from "../who.ts";
import { type Asked, LOOSE } from "./questions.ts";
import { ratioOf, Tile } from "./Tile.tsx";
import type { Thing } from "./things.ts";

/** So wide, in pictures as wide as they are high, the finds still have room beside the words. */
const FEW = 3.3;

/** Who is on `question`: those whose brief says it, else those whose brief says none. */
function helpersOn(all: readonly RoomHelper[], question: string) {
  const own = all.filter((one) => one.question === question);
  return own.length > 0 ? own : all.filter((one) => one.question === undefined);
}

function AtWork({ helpers }: { helpers: readonly RoomHelper[] }) {
  if (helpers.length === 0) return null;
  return (
    <ul className="ask-work" aria-label="The team at work">
      {helpers.slice(0, 3).map((one) => (
        <li key={`${one.agent} ${one.since}`} dir="auto">
          <b>{memberOf(one.agent).name}</b> {one.task}
        </li>
      ))}
    </ul>
  );
}

/** The film with only those at work who are on this; where nobody is, all of them say what they do. */
const on = (detail: RoomFilmResponse, helpers: readonly RoomHelper[]): RoomFilmResponse =>
  detail.work && helpers.length > 0
    ? { ...detail, work: { ...detail.work, helpers: helpers.toReversed() } }
    : detail;

export function Question(props: {
  asked: Asked;
  detail: RoomFilmResponse;
  things: readonly Thing[];
  source: Source;
  sample: string;
  working: boolean;
  away: boolean;
  who?: Told | undefined;
  helpers: readonly RoomHelper[];
  fresh: ReadonlySet<string>;
  /** The find that his words are on. */
  selected: string | undefined;
  comments: ReadonlyMap<string, number>;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onOpen(id: string): void;
  onMark?: ((id: string, mark: FindMark) => void) | undefined;
  onComment?: ((id: string) => void) | undefined;
  /** Opens the field for his answer to it. */
  onReply?: (() => void) | undefined;
  /** What stands over the question. */
  above: ReactNode;
}) {
  const { asked, things, source, working, away, fresh, comments, onMark, onComment } = props;
  const { finds, question, answer, key } = asked;
  const n = finds.length;
  const his = asked.why !== undefined;
  const looking = working && key !== LOOSE && !his;
  /** Nothing to see yet: those who look for it have the place of the finds. */
  const empty = looking && n === 0;
  const helpers = helpersOn(props.helpers, question);
  const sum = finds.reduce((all, thing) => all + ratioOf(thing), 0);
  return (
    <main className="spot">
      {props.above}
      <div
        className="topic-page"
        data-n={n}
        data-few={n > 0 && sum <= FEW ? "" : undefined}
        style={{ "--n": n, "--sum": sum } as CSSProperties}
      >
        <header className="topic">
          {his && (
            <p className="topic-his" data-answered={answer ? "" : undefined}>
              <span className="state-dot" aria-hidden="true" />
              {answer ? "You were asked" : "A question for you"}
            </p>
          )}
          {looking ? (
            <h1 ref={props.heading} tabIndex={-1} className="topic-team" dir="auto">
              <span className="state-dot" aria-hidden="true" />
              <span>
                {empty || !answer ? "Being looked into: " : "The team found out: "}
                {question}
              </span>
            </h1>
          ) : (
            <h1 ref={props.heading} tabIndex={-1} className="topic-title" dir="auto">
              {question}
            </h1>
          )}
          {answer && (
            <p className="topic-answer" data-large={looking && !empty ? "" : undefined} dir="auto">
              {answer}
            </p>
          )}
          {his && !answer && (
            <>
              <p className="topic-answer" dir="auto">
                <b>Why we ask:</b> {asked.why}
              </p>
              {props.onReply && (
                <button type="button" className="topic-reply" onClick={props.onReply}>
                  Write your answer
                </button>
              )}
            </>
          )}
          {empty && !answer && (
            <p className="topic-quiet">
              {away
                ? nobodyWorks(props.who)
                : "Nothing for you to do here yet. What the team finds arrives by itself."}
            </p>
          )}
          {looking && !empty && !away && <AtWork helpers={helpers} />}
          {!looking && !his && n === 0 && (
            <p className="topic-quiet">The team found no picture for this one.</p>
          )}
        </header>
        {empty && !away && (
          <div className="spot-crew">
            <CrewStage detail={on(props.detail, helpers)} />
          </div>
        )}
        {n > 0 && (
          <ul className="tiles" aria-label={`Found: ${question}`}>
            {finds.map((thing) => (
              <Tile
                key={thing.id}
                {...{ thing, source }}
                sample={props.sample}
                alone={n === 1}
                selected={thing.id === props.selected}
                isNew={fresh.has(thing.id)}
                parent={things.find(({ id }) => id === thing.from)?.title}
                comments={comments.get(thing.id) ?? 0}
                onOpen={() => props.onOpen(thing.id)}
                onSay={onMark && ((says) => onMark(thing.id, says ?? "none"))}
                onComment={onComment && (() => onComment(thing.id))}
                onAnswer={onMark && ((mark) => onMark(thing.id, mark))}
              />
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
