/** What the owner should know before reading the submission: the engine, the round, what is amiss. */
import type { Note, RoomSubmission } from "@framevise/spec";
import { Notice } from "../../shared/ui/index.ts";
import { formatName } from "../words.ts";
import { count, noteWords, PLAN_UNREAD } from "./model.ts";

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
  /** For a screen with no plan error to read: says the plan did not. */
  planUnread?: boolean;
}) {
  const { submission, notes } = props;
  return (
    <>
      {/* There before it has anything to say, so what appears in it is announced. */}
      <div className="notices" role="status" aria-atomic="false">
        {submission?.planError && (
          <Notice as="div" tone="bad">
            <p>
              {PLAN_UNREAD} Approve is off, and the files shown are the folder as it is, not a
              chosen set of key pictures.
            </p>
            <p className="muted">
              {submission.planError.replace(/^the plan could not be read: /, "What is wrong: ")}
            </p>
          </Notice>
        )}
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
      {submission?.moved && (
        <Notice as="div" className="yours">
          <p>
            <strong>Moved since the grey film:</strong>
          </p>
          <ul>
            {submission.moved.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="muted">
            This compares the film's files and timing with the grey film you approved, not the
            picture.
          </p>
        </Notice>
      )}
      {props.lastAsked && (
        <Notice className="yours">
          <strong>Last time you asked:</strong> {props.lastAsked}
        </Notice>
      )}
      {notes.length > 0 && (
        <details className="notice yours">
          <summary>{count(notes.length, "open note")} on this film</summary>
          <ul>
            {notes.map((note) => {
              // Only a note on a format was made on a still.
              const said = noteWords(
                note.text,
                note.where.format ? submission?.moments : undefined,
              );
              return (
                <li key={note.id}>
                  {said.picture && <span className="muted">{said.picture} · </span>}
                  {note.where.format && (
                    <span className="muted">{formatName(note.where.format)} · </span>
                  )}
                  {said.text} <span className="muted">({note.state})</span>
                  {note.where.region && <span className="muted">, {props.where(note)}</span>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {submission?.truncated && (
        <Notice tone="bad">
          The list of submitted files is cut short, so some files or stills are not listed.
        </Notice>
      )}
      {(!submission || submission.files.length === 0) && (
        <Notice tone="bad">
          {/* `material` is set when something lies there that framevise does not list. */}
          {submission?.material
            ? "framevise has no video of its own to show here. Ask for changes, and the agent makes it again."
            : "No submitted files are on disk for this stage. There is nothing to approve."}
        </Notice>
      )}
      {props.planUnread && !submission?.planError && <Notice tone="bad">{PLAN_UNREAD}</Notice>}
    </>
  );
}
