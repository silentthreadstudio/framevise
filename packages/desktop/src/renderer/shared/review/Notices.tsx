/** What the owner should know before reading the submission: the engine, the round, what is amiss. */
import type { Note, RoomSubmission } from "@framevise/spec";
import { Notice } from "../../shared/ui/index.ts";
import { count, PLAN_UNREAD } from "./model.ts";

/** Stays on screen, and keeps the focus, while what it asked for is on its way. */
export function LoadAgain({ busy, onPress }: { busy: boolean; onPress(): void }) {
  return (
    <button
      type="button"
      className="load-again"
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
  /** How often in a row that read has failed: each try is answered on screen. */
  staleReads: number | undefined;
  reopened: boolean;
  lastAsked: string | undefined;
  notes: readonly Note[];
  /** Where a note's region is, in words. */
  where(note: Note): string | undefined;
  /** Reads the gate again, after a read of it that did not come. */
  onReread: (() => void) | undefined;
  submission: RoomSubmission | undefined;
  /** The styleframe plan could not be read, and nothing by the verdicts says so. */
  planUnread: boolean;
}) {
  const { submission, notes } = props;
  return (
    <>
      {/* There before it has anything to say, so what appears in it is announced. */}
      <div className="notices" role="status" aria-atomic="false">
        {!props.online && (
          <Notice tone="bad">
            The engine stopped. This page connects again by itself, and loads the files again then.
          </Notice>
        )}
        {props.stale && (
          <Notice tone="bad">
            Could not read the gate again: {props.stale}.{" "}
            {(props.staleReads ?? 0) > 1 && `Tried ${count(props.staleReads ?? 0, "time")}. `}
            {props.online && (
              <button type="button" onClick={props.onReread}>
                Try again
              </button>
            )}
          </Notice>
        )}
        {props.reopened && (
          <Notice>This gate was opened again. What you see has been loaded again.</Notice>
        )}
      </div>
      {props.lastAsked && (
        <Notice className="yours">
          <strong>Last time you asked:</strong> {props.lastAsked}
        </Notice>
      )}
      {notes.length > 0 && (
        <details className="notice yours">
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
        <Notice tone="bad">
          The engine lists only the first {submission.files.length} submitted files.
        </Notice>
      )}
      {(!submission || submission.files.length === 0) && (
        <Notice tone="bad">
          No submitted files are on disk for this stage. There is nothing to approve.
        </Notice>
      )}
      {props.planUnread && <Notice tone="bad">{PLAN_UNREAD}</Notice>}
    </>
  );
}
