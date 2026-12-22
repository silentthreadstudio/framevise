/** What the owner should know before reading the submission: the engine, the round, what is amiss. */
import type { Note, RoomSubmission } from "@framevise/spec";
import { count } from "./model.ts";

export const RELOADED_ID = "reloaded";

/** Stays on screen, and keeps the focus, while what it asked for is on its way. */
export function LoadAgain({ busy, onPress }: { busy: boolean; onPress(): void }) {
  return (
    <button
      type="button"
      className="quiet load-again"
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onPress}
    >
      {busy ? "Loading again" : "Load again"}
    </button>
  );
}

export function Notices(props: {
  online: boolean;
  stale: string | undefined;
  reopened: boolean;
  lastAsked: string | undefined;
  notes: readonly Note[];
  /** Where a note's region is, in words. */
  where(note: Note): string | undefined;
  /** What is wrong with the files, when loading them again may help. */
  trouble: string | undefined;
  reloading: boolean;
  /** Load again brought everything. */
  reloaded: boolean;
  onLoadAgain(): void;
  submission: RoomSubmission | undefined;
  styleframes: boolean;
}) {
  const { submission, notes } = props;
  return (
    <>
      {/* There before it has anything to say, so what appears in it is announced. */}
      <div className="notices" role="status" aria-atomic="false">
        {!props.online && (
          <p className="notice bad">The engine stopped. This page connects again by itself.</p>
        )}
        {props.stale && <p className="notice bad">Could not read the gate again: {props.stale}</p>}
        {props.reopened && (
          <p className="notice">This gate was opened again. What you see has been loaded again.</p>
        )}
        {(props.trouble || props.reloading) && (
          <p className={props.reloading ? "notice" : "notice bad"}>
            {props.reloading ? "Loading the files again." : props.trouble}{" "}
            <LoadAgain busy={props.reloading} onPress={props.onLoadAgain} />
          </p>
        )}
        {props.reloaded && (
          <p className="notice" id={RELOADED_ID} tabIndex={-1}>
            Everything loaded this time.
          </p>
        )}
      </div>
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
                {note.where.region && <span className="muted">, {props.where(note)}</span>}
              </li>
            ))}
          </ul>
        </details>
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
