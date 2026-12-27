/** What he answered, word for word, over what he answered it about. */
import type { Decision, Note } from "@framevise/spec";
import type { ReactNode } from "react";
import { Notice } from "../../shared/ui/index.ts";
import { answered } from "./model.ts";

export const SAID_ID = "said";

export function Said(props: {
  decision: Decision;
  /** The title of his pick. */
  picked: string | undefined;
  notes: readonly Note[];
  place(note: Note): string | undefined;
  /** What comes after it. */
  children?: ReactNode;
}) {
  const { decision, picked, notes, place } = props;
  const { note, at, from } = decision;
  return (
    <Notice as="div" className="yours said-block" id={SAID_ID}>
      <p>
        <strong>{answered(decision)}</strong> <span className="muted">{when(at)}</span>
      </p>
      {picked && (
        <p>
          {from === "chat" ? "The Director understood: " : "You picked: "}
          <strong>{picked}</strong>
        </p>
      )}
      {note && (
        <blockquote className="said-note" dir="auto">
          {note}
        </blockquote>
      )}
      {notes.length > 0 && (
        <ul className="said-notes" aria-label="Your notes">
          {notes.map((one) => (
            <li key={one.id} dir="auto">
              <span className="muted">{place(one) ?? "Note"}:</span> {one.text}
            </li>
          ))}
        </ul>
      )}
      {props.children}
    </Notice>
  );
}

/** The day and the minute: a second says nothing to the owner. */
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
