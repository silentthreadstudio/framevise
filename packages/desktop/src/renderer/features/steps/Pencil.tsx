/** The way to write on one row by keyboard, and what he wrote on a row or an answer, where he said it. */
import type { Note, NoteAt } from "@framevise/spec";
import { Button, Icon } from "../../shared/ui/index.ts";
import type { Pen } from "./use-pen.ts";

const same = (a: NoteAt, b: NoteAt | undefined) =>
  a.step === b?.step &&
  a.answer === b.answer &&
  a.row === b.row &&
  a.moment === b.moment &&
  a.ask === b.ask;

export const noteId = ({ answer, row }: NoteAt) => `note-${answer ?? row}`;

export function Pencil({ at, on, pen }: { at: NoteAt; on: string; pen: Pen }) {
  const { write } = pen;
  if (!write) return null;
  return (
    <Button variant="quiet" className="pencil" id={noteId(at)} onClick={() => write({ at, on })}>
      <Icon name="pencil" />
      Note
      <span className="sr-only"> on {on}</span>
    </Button>
  );
}

export function Notes(props: {
  at: NoteAt;
  pen: Pen;
  /** Those the engine has. */
  sent: readonly Note[];
}) {
  const { at, pen, sent } = props;
  return (
    <>
      {pen.marks
        .filter((mark) => mark.was === undefined && same(at, mark.at))
        .map((mark) => (
          <button
            key={mark.key}
            type="button"
            className="pencil-said"
            dir="auto"
            title="Change this note"
            onClick={() => pen.edit(mark)}
          >
            <span className="sr-only">Your note: </span>
            {mark.text}
          </button>
        ))}
      {sent
        .filter(({ where }) => same(at, where.at))
        .map((note) => (
          <div key={note.id} className="pencil-said" data-part="note">
            <span className="sr-only">Your note: </span>
            <p dir="auto">{note.text}</p>
            {note.reply && (
              <p className="reply-line" dir="auto">
                <strong>The Director:</strong> {note.reply}
              </p>
            )}
          </div>
        ))}
    </>
  );
}
