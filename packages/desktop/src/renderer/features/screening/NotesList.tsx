/** The notes the film already has, beside the picture. Each goes to its own time. */

import { about, type Numbered, startOf, when } from "../../shared/player/notes.ts";
import { Button, Icon } from "../../shared/ui/index.ts";

export const NOTES_ID = "notes";

export function NotesList(props: {
  notes: readonly Numbered[];
  selected: string | undefined;
  /** Whether the video on screen holds the note's time. */
  reaches(entry: Numbered): boolean;
  /** Why a note's time cannot be gone to on the video on screen. */
  away?: string;
  onPick(entry: Numbered): void;
  onFold(): void;
}) {
  return (
    <section className="notes-list" id={NOTES_ID} aria-labelledby="notes-title">
      <header>
        <h2 className="notes-title" id="notes-title">
          Your notes {props.notes.length > 0 && <span className="muted">{props.notes.length}</span>}
        </h2>
        <Button
          variant="quiet"
          className="notes-fold"
          title="Hide notes"
          aria-label="Hide notes"
          aria-expanded="true"
          aria-controls={NOTES_ID}
          onClick={props.onFold}
        >
          <Icon name="left" />
        </Button>
      </header>
      {props.notes.length === 0 ? (
        <p className="no-notes muted">No open notes on this film.</p>
      ) : (
        <ol>
          {props.notes.map((entry) => {
            const { note, number } = entry;
            const time = when(note);
            const body = (
              <>
                <span className="note-head">
                  <span className="badge">
                    <span className="sr-only">Note </span>
                    {number}
                  </span>
                  {time && <span className="note-time">{time}</span>}
                </span>
                <span className="note-text" dir="auto">
                  {note.text}
                </span>
                <span className="note-about">{about(note)}</span>
                {note.reply && <span className="note-reply">Your agent: {note.reply}</span>}
              </>
            );
            return (
              <li key={note.id}>
                {props.reaches(entry) ? (
                  <button
                    type="button"
                    className="note"
                    data-note={note.id}
                    aria-current={props.selected === note.id ? "true" : undefined}
                    onClick={() => props.onPick(entry)}
                  >
                    {body}
                  </button>
                ) : (
                  // With no time, or a time this video does not show, there is nowhere to go.
                  <div className="note">
                    {body}
                    {startOf(note) !== undefined && props.away && (
                      <span className="note-about">{props.away}</span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
