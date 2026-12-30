/**
 * One topic of the canvas: what the team wanted to know, what it knows so far, and under it all that
 * was found for it. A question of the team is never put to him; the rare one that only he can answer
 * is, and it says why it is asked.
 */
import type { FindMark, RoomHelper } from "@framevise/spec";
import type { ReactNode } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { memberOf } from "../team/team.ts";
import { NOBODY_WORKS } from "../who.ts";
import { type Asked, LOOSE, waits } from "./questions.ts";
import { Tile } from "./Tile.tsx";
import type { Thing } from "./things.ts";

/** Who is on `question`: those whose brief says it, else those whose brief says none. */
function AtWork({ helpers: all, question }: { helpers: readonly RoomHelper[]; question: string }) {
  const own = all.filter((one) => one.question === question);
  const helpers = own.length > 0 ? own : all.filter((one) => one.question === undefined);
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

export function Question(props: {
  asked: Asked;
  things: readonly Thing[];
  source: Source;
  sample: string;
  working: boolean;
  away: boolean;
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
  return (
    <main className="spot">
      {props.above}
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
              {answer ? "The team found out: " : "The team is finding out: "}
              {question}
            </span>
          </h1>
        ) : (
          <h1 ref={props.heading} tabIndex={-1} className="topic-title" dir="auto">
            {question}
          </h1>
        )}
        {answer && (
          <p className="topic-answer" data-large={looking ? "" : undefined} dir="auto">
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
        {looking && !answer && n === 0 && (
          <p className="topic-quiet">
            {away
              ? NOBODY_WORKS
              : "Nothing for you to do here yet. What the team finds arrives by itself."}
          </p>
        )}
        {looking && !away && <AtWork helpers={props.helpers} question={question} />}
        {!looking && !his && n === 0 && (
          <p className="topic-quiet">The team found no picture for this one.</p>
        )}
      </header>
      {n > 0 && (
        <ul className="tiles" data-few={n < 3 ? "" : undefined} aria-label={`Found: ${question}`}>
          {finds.map((thing) => (
            <Tile
              key={thing.id}
              {...{ thing, source }}
              sample={props.sample}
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
    </main>
  );
}
