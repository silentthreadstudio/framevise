/** What the owner should know before reading the submission: the engine, the round, what is amiss. */
import type { Note, RoomSubmission } from "@framevise/spec";
import { count } from "./model.ts";

export function Notices(props: {
  online: boolean;
  stale: string | undefined;
  reopened: boolean;
  lastAsked: string | undefined;
  notes: readonly Note[];
  failed: boolean;
  onRetry: (() => void) | undefined;
  submission: RoomSubmission | undefined;
  styleframes: boolean;
}) {
  const { submission, notes } = props;
  return (
    <>
      {!props.online && (
        <p className="notice bad">The engine stopped. This page connects again by itself.</p>
      )}
      {props.stale && <p className="notice bad">Could not read the gate again: {props.stale}</p>}
      {props.reopened && (
        <p className="notice">This gate was opened again. What you see has been loaded again.</p>
      )}
      {props.lastAsked && (
        <p className="notice">
          <strong>Last time you asked:</strong> {props.lastAsked}
        </p>
      )}
      {notes.length > 0 && (
        <details className="notice">
          <summary>{count(notes.length, "open note")} on this film</summary>
          <ul>
            {notes.map((note) => (
              <li key={note.id}>
                {note.where.format && <span className="muted">{note.where.format} · </span>}
                {note.text} <span className="muted">({note.state})</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {props.failed && (
        <p className="notice bad">
          Some files are not all there or did not load.{" "}
          <button type="button" className="quiet" onClick={props.onRetry}>
            Load again
          </button>
        </p>
      )}
      {submission?.truncated && (
        <p className="notice bad">
          The engine lists only the first {submission.files.length} submitted files.
        </p>
      )}
      {(!submission || submission.files.length === 0) && (
        <p className="notice bad">
          No submitted files are on disk for this stage. There is nothing to approve.
        </p>
      )}
      {props.styleframes && submission && !submission.moments && (
        <p className="notice bad">The styleframe plan could not be read.</p>
      )}
    </>
  );
}
