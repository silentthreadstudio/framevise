/** His notes on one picture or clip, each with its number and its second. A press goes there. */
import type { Mark } from "../../shared/review/draft.ts";
import { Button } from "../../shared/ui/index.ts";
import { moment } from "../../shared/words.ts";

export interface Listed {
  mark: Mark;
  number: number;
  /** Written and not sent: it can still be taken away. */
  own: boolean;
  /** What the Director says he did about it. */
  reply?: string | undefined;
}

export function NoteList(props: {
  notes: readonly Listed[];
  onOpen(mark: Mark): void;
  /** Absent once they are sent. */
  onRemove?: (mark: Mark) => void;
}) {
  const { notes, onOpen, onRemove } = props;
  if (notes.length === 0) return null;
  return (
    <ol className="marks" aria-label="Your notes">
      {notes.map(({ mark, number, own, reply }) => (
        <li key={mark.key}>
          <button type="button" className="mark-line" onClick={() => onOpen(mark)}>
            <span className="badge">{number}</span>
            {mark.time !== undefined && <span className="note-time">{moment(mark.time)}</span>}
            <span className="mark-text" dir="auto">
              {mark.text}
            </span>
          </button>
          {own && onRemove && (
            <Button variant="quiet" className="mark-remove" onClick={() => onRemove(mark)}>
              Remove<span className="sr-only"> note {number}</span>
            </Button>
          )}
          {reply && (
            <p className="reply-line" dir="auto">
              The Director: {reply}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
