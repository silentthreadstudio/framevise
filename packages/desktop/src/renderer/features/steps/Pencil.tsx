/** The owner's note on one thing of the page. It is kept as he writes; empty, it is gone. */
import { type Note, type NoteAt, ROOM_TEXT_MAX } from "@framevise/spec";
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../../shared/ui/index.ts";

export interface Pens {
  text(at: NoteAt): string;
  /** Absent once the step is answered. */
  write?: (at: NoteAt, text: string) => void;
  /** The notes sent with the answer on screen. */
  sent: readonly Note[];
}

export const noteId = ({ answer, row }: NoteAt) => `note-${answer ?? row}`;

export function Pencil({ at, on, pens }: { at: NoteAt; on: string; pens: Pens }) {
  const text = pens.text(at);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = open || text !== "";
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const sent = pens.sent.filter(
    ({ where }) => where.at?.answer === at.answer && where.at?.row === at.row,
  );
  const { write } = pens;
  if (!write) {
    return sent.map((note) => (
      <div key={note.id} className="pencil-said" data-part="note">
        <span className="sr-only">Your note: </span>
        <p dir="auto">{note.text}</p>
        {note.reply && (
          <p className="reply-line" dir="auto">
            <strong>The Director:</strong> {note.reply}
          </p>
        )}
      </div>
    ));
  }
  const close = () => {
    write(at, "");
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  };
  if (!shown) {
    return (
      <Button
        variant="quiet"
        className="pencil"
        id={noteId(at)}
        ref={button}
        onClick={() => setOpen(true)}
      >
        <Icon name="pencil" />
        Note
        <span className="sr-only"> on {on}</span>
      </Button>
    );
  }
  return (
    <div className="pencil-note">
      <textarea
        ref={field}
        className="pencil-text"
        id={noteId(at)}
        aria-label={`Your note on ${on}`}
        placeholder="What should change here?"
        rows={1}
        maxLength={ROOM_TEXT_MAX}
        value={text}
        onChange={(event) => {
          // Open while he writes: taking every letter back does not take the field away.
          setOpen(true);
          write(at, event.target.value);
        }}
        onBlur={() => {
          if (text.trim()) return;
          write(at, "");
          setOpen(false);
        }}
        // Escape never throws words away; the button does.
        onKeyDown={(event) => event.key === "Escape" && !text.trim() && close()}
      />
      {text && (
        <Button variant="quiet" onClick={close}>
          Remove
          <span className="sr-only"> your note on {on}</span>
        </Button>
      )}
    </div>
  );
}
