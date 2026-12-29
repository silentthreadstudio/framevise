/**
 * One question of the team on a page: the question at the left with what is known so far, and all
 * that was found for it, large, at the right.
 */
import type { FindMark, RoomHelper } from "@framevise/spec";
import type { CSSProperties, ReactNode } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Page, type Picture } from "../parts/Page.tsx";
import { type Asked, gridOf, LOOSE } from "./questions.ts";
import { Tile } from "./Tile.tsx";
import { looksOf, type Thing, teamName } from "./things.ts";

/** What colours the page: the first picture that was found for it, so that it stays. */
function groundFor(finds: readonly Thing[], source: Source): Picture | undefined {
  for (const thing of finds) {
    const [file] = looksOf(thing);
    if (!file) continue;
    const src = source.client.mediaUrl(source.film, file.path, thing.version);
    return { src, alt: "", wash: 0.85, ...(file.kind === "video" ? { video: 1 } : {}) };
  }
  return undefined;
}

/**
 * Who is at work on `question`: those whose brief says it. Those whose brief says none stand on every
 * question, and none of them is said to be on this one.
 */
export function AtWork({
  helpers: all,
  question,
}: {
  helpers: readonly RoomHelper[];
  question?: string | undefined;
}) {
  const own = all.filter((one) => question !== undefined && one.question === question);
  const helpers = own.length > 0 ? own : all.filter((one) => one.question === undefined);
  if (helpers.length === 0) return null;
  const where = own.length > 0 ? " on this question" : " now";
  return (
    <section className="ask-work" aria-label="The team at work">
      <h2>{helpers.length === 1 ? `At work${where}` : `${helpers.length} at work${where}`}</h2>
      <ul>
        {helpers.slice(0, 3).map((one) => (
          <li key={`${one.agent} ${one.since}`} dir="auto">
            <b>{teamName(one.agent)}</b> {one.task}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Question(props: {
  asked: Asked;
  /** Which it is of how many questions. */
  at: number;
  of: number;
  things: readonly Thing[];
  source: Source;
  sample: string;
  working: boolean;
  away: boolean;
  helpers: readonly RoomHelper[];
  fresh: ReadonlySet<string>;
  selected: string | undefined;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onSelect(id: string): void;
  onOpen(id: string): void;
  onMark?: ((id: string, mark: FindMark) => void) | undefined;
  /** What stands over the question. */
  above: ReactNode;
  children?: ReactNode;
}) {
  const { asked, things, source, working, fresh, onMark } = props;
  const { finds, question, answer, key } = asked;
  const n = finds.length;
  const grid = gridOf(n || 6);
  const count = n === 1 ? "One find" : `${n} finds`;
  return (
    <Page
      picture={groundFor(finds, source)}
      see={
        <div
          className="tiles-room"
          style={{ "--cols": grid.cols, "--rows": grid.rows } as CSSProperties}
          data-cols={grid.cols}
          data-more={n > grid.cols * grid.rows || n > 9 ? "" : undefined}
        >
          {n === 0 ? (
            // The places where the finds will stand.
            <ul className="tiles" aria-hidden="true">
              {Array.from({ length: 6 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: six places, always the same
                <li key={i} className="tile" data-empty="">
                  <div className="tile-face" />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="tiles" aria-label={`Found for: ${question}`}>
              {finds.map((thing) => (
                <Tile
                  key={thing.id}
                  {...{ thing, source }}
                  sample={props.sample}
                  selected={thing.id === props.selected}
                  isNew={fresh.has(thing.id)}
                  parent={things.find(({ id }) => id === thing.from)?.title}
                  onSelect={() => props.onSelect(thing.id)}
                  onOpen={() => props.onOpen(thing.id)}
                  onSay={onMark && ((says) => onMark(thing.id, says ?? "none"))}
                  onAnswer={onMark && ((mark) => onMark(thing.id, mark))}
                />
              ))}
            </ul>
          )}
        </div>
      }
    >
      {props.above}
      {key !== LOOSE && (
        <p className="see-n">
          {props.at} of {props.of} {props.of === 1 ? "question" : "questions"}
        </p>
      )}
      <h1
        ref={props.heading}
        tabIndex={-1}
        className="see-title"
        data-long={question.length > 48 ? "" : undefined}
        dir="auto"
      >
        {question}
      </h1>
      {answer && (
        <p className="see-p" dir="auto">
          {answer}
        </p>
      )}
      <p className="see-quiet">
        {n === 0
          ? working
            ? "Nothing here yet. What the team finds arrives by itself."
            : "Nothing was found for this one."
          : onMark
            ? `${count}. Like what belongs in your film, and the team follows it.`
            : `${count}.`}
      </p>
      {working && props.away && (
        <p className="see-quiet">Nobody works on it now. Go on in the chat.</p>
      )}
      {working && !props.away && <AtWork helpers={props.helpers} question={question} />}
      {props.children}
    </Page>
  );
}
