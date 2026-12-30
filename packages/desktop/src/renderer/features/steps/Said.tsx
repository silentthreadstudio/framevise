/**
 * That he answered, where it was not by the app's own buttons or the film is done. His comments and
 * what came of them are in the panel.
 */
import type { Decision } from "@framevise/spec";
import type { ReactNode } from "react";
import { Notice } from "../../shared/ui/index.ts";
import { answered } from "./model.ts";

export const SAID_ID = "said";

export function Said(props: {
  decision: Decision;
  /** The title of his pick. */
  picked: string | undefined;
  /** What comes after it. */
  children?: ReactNode;
  /** Also where the app's own buttons gave it: on a finished film. */
  always?: boolean;
}) {
  const { decision, picked, always } = props;
  const { note, at, from } = decision;
  if (from === "app" && !always) return props.children;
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
      {props.children}
    </Notice>
  );
}

/** The day and the minute: a second says nothing to the owner. */
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
