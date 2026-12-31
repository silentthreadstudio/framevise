/** The words of the page for one part: its number, its name, what we see, and what is in doubt. */
import { inSeconds } from "@framevise/spec";
import { useState } from "react";
import type { Mark } from "../../../shared/review/draft.ts";
import type { Tile } from "./order.ts";
import { heard, lead } from "./words.ts";

export function Part(props: {
  tile: Tile;
  /** How many parts the film has. */
  all: number;
  /** "new in this round", "moved". */
  words: readonly string[];
  weak: string | undefined;
  /** The Director has a doubt that is of another part, or of the whole film: shows it. */
  onDoubt: (() => void) | undefined;
  /** His notes that wait on it. */
  notes: readonly Mark[];
  numbers: ReadonlyMap<string, number>;
  onNote(mark: Mark): void;
  heading: React.RefObject<HTMLHeadingElement | null>;
}) {
  const { tile, all, words, weak, onDoubt, notes, numbers, onNote, heading } = props;
  const { now, at = 0 } = tile;
  const { title, seconds, see, moment } = now;
  const [more, setMore] = useState(false);
  const short = see ? lead(see) : "";
  const sound = moment?.hear ? heard(moment.hear) : "";
  const rest = short !== (see ?? "") || (moment?.hear ?? "") !== "" || moment?.becomes;
  return (
    <>
      <p className="part-n">
        {[
          `${at + 1} of ${all}`,
          ...(moment?.big ? ["the big moment"] : []),
          ...(moment?.hard ? ["tried first"] : []),
          ...words,
        ].join(", ")}
        {onDoubt && (
          <button type="button" className="bare part-more panel-says" onClick={onDoubt}>
            One doubt
          </button>
        )}
      </p>
      <h1
        ref={heading}
        tabIndex={-1}
        className="part-title"
        data-long={title.length > 24 ? "very" : title.length > 14 ? "" : undefined}
        dir="auto"
      >
        {title}
      </h1>
      {more ? (
        <dl className="part-all">
          {[
            ["We see", see],
            ["We hear", moment?.hear],
            ["It becomes", moment?.becomes],
          ].map(
            ([name, text]) =>
              text && (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd dir="auto">{text}</dd>
                </div>
              ),
          )}
        </dl>
      ) : (
        <p className="part-see" dir="auto">
          {short || "Say what we see here."}
        </p>
      )}
      {moment?.new && (
        <p className="part-quiet" dir="auto">
          <strong>New in the picture:</strong> {moment.new}
        </p>
      )}
      <p className="part-quiet" dir="auto">
        {`${inSeconds(seconds)}.`}
        {sound && !more && ` ${sound}.`}
        {rest && (
          <button
            type="button"
            className="bare part-more"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            {more ? "Less" : "More"}
          </button>
        )}
      </p>
      {weak && (
        <p className="part-quiet panel-says" dir="auto">
          <strong>Not sure yet:</strong> {weak}
        </p>
      )}
      {notes.length > 0 && (
        <ul className="part-notes" aria-label="Your comments on this part">
          {notes.map((mark) => (
            <li key={mark.key}>
              <button
                type="button"
                className="bare"
                title="Change this comment"
                onClick={() => onNote(mark)}
              >
                <b>{numbers.get(mark.key)}</b>
                <span dir="auto">{mark.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
