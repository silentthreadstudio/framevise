/**
 * What he can say of a find without opening it: the heart, the cross, and a comment, with how many
 * there are. They stand under the picture and never on it.
 */
import { Icon } from "../../../shared/ui/index.ts";
import type { Thing } from "./things.ts";

export interface SaysProps {
  thing: Pick<Thing, "title" | "mark">;
  /** How many comments it has. */
  comments: number;
  /** Absent where it would reach nobody. */
  onSay?: ((says: "like" | "no" | undefined) => void) | undefined;
  onComment?: (() => void) | undefined;
}

export function Says({ thing: { title, mark }, comments, onSay, onComment }: SaysProps) {
  const count = `${comments} ${comments === 1 ? "comment" : "comments"}`;
  const key = (says: "like" | "no") => (
    <button
      type="button"
      className="bare says-key"
      data-says={says}
      aria-pressed={mark === says}
      aria-label={`${says === "like" ? "Like" : "No to"} ${title}`}
      title={says === "like" ? "Like" : "Not this"}
      onClick={() => onSay?.(mark === says ? undefined : says)}
    >
      <Icon name={says === "like" ? "heart" : "no"} />
    </button>
  );
  /** Said, where nothing can be said any more. */
  const was = (says: "like" | "no") => (
    <span className="says-key" data-says={says} data-still="">
      <Icon name={says === "like" ? "heart" : "no"} />
      <span className="sr-only">{says === "like" ? "You like it" : "You said no"}</span>
    </span>
  );
  return (
    <span className="says">
      {onSay ? (
        <>
          {key("like")}
          {key("no")}
        </>
      ) : (
        (mark === "like" || mark === "no") && was(mark)
      )}
      {onComment ? (
        <button
          type="button"
          className="bare says-key"
          data-says="comment"
          data-has={comments > 0 ? "" : undefined}
          aria-label={
            comments > 0 ? `${count} on “${title}”. Write one` : `Write a comment on “${title}”`
          }
          title={comments > 0 ? count : "Ask, or say what to change"}
          onClick={onComment}
        >
          <Icon name="comment" />
          {comments > 0 && <b>{comments}</b>}
        </button>
      ) : (
        comments > 0 && (
          <span className="says-key" data-says="comment" data-has="" data-still="">
            <Icon name="comment" />
            <b aria-hidden="true">{comments}</b>
            <span className="sr-only">{count}</span>
          </span>
        )
      )}
    </span>
  );
}
