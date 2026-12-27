/**
 * The owner's answer, held at the bottom of the window: his words, and beside them the two ways to
 * send them. Once sent, the same place says what he sent and where he said it.
 */
import { type Decision, type Note, ROOM_TEXT_MAX, type Sheet, type StepId } from "@framevise/spec";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Draft, putBack, type Update } from "../../shared/review/draft.ts";
import { count } from "../../shared/review/model.ts";
import { Button, Notice } from "../../shared/ui/index.ts";
import { answered, missing, onYes, written } from "./model.ts";

export const REPLY_ID = "reply";
const WORDS_ID = "reply-words";
export const SAID_ID = "said";

export function Reply(props: {
  step: StepId;
  sheet: Sheet;
  draft: Draft;
  onDraft: Update;
  choices: number;
  picked: string | undefined;
  /** What a kept note is on, for a reader and for words put back. */
  place(word: Draft["earlier"][number]): string | undefined;
  online: boolean;
  sending: boolean;
  error: string | undefined;
  onSend(verdict: "approve" | "changes"): void;
  /** The film has its yes already: only a change can be sent. */
  finished?: { asked: boolean; onLeave(): void };
}) {
  const { finished } = props;
  const { step, sheet, draft, onDraft, choices, picked, place, online, sending, error, onSend } =
    props;
  const lacks = missing(draft, choices, step);
  const notes = written(draft);
  const off = !online || sending;
  /** He pressed Change this with nothing written. */
  const [wordless, setWordless] = useState(false);
  const words = useRef<HTMLTextAreaElement>(null);
  // He pressed "Change this" on the finished film: the next thing is his words.
  const asked = finished?.asked ?? false;
  useEffect(() => {
    if (asked) words.current?.focus({ preventScroll: true });
  }, [asked]);
  const change = () => {
    if (lacks.change === undefined) return onSend("changes");
    setWordless(true);
    words.current?.focus();
  };
  const why = !online
    ? "framevise stopped. Your words are kept, and you can send them once it is back."
    : sending
      ? "Sending."
      : ((wordless ? lacks.change : undefined) ??
        lacks.yes ??
        (finished
          ? "You said yes to this film. A change opens it again."
          : notes === 0
            ? onYes(step, sheet)
            : `Your ${notes === 1 ? "note goes" : `${notes} notes go`} with your answer.`));
  return (
    <form
      className="reply"
      id={REPLY_ID}
      aria-label="Your answer"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="reply-inner">
        {error && (
          <Notice tone="bad" role="alert">
            {error}
          </Notice>
        )}
        {draft.earlier.length > 0 && (
          <details className="notice yours reply-kept">
            <summary>{count(draft.earlier.length, "thing")} you wrote and did not send</summary>
            <ul className="reply-list">
              {draft.earlier.map((word) => {
                const on = place(word);
                return (
                  <li key={word.key}>
                    <p className="said-before" dir="auto">
                      {on && <strong>{on}: </strong>}
                      {word.text}
                    </p>
                    <Button
                      variant="quiet"
                      onClick={() =>
                        onDraft((d) => {
                          const named = (e: typeof word) =>
                            e.key === word.key && on ? { ...e, text: `${on}: ${e.text}` } : e;
                          return putBack({ ...d, earlier: d.earlier.map(named) }, word.key);
                        })
                      }
                    >
                      Use it
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() =>
                        onDraft((d) => ({
                          ...d,
                          earlier: d.earlier.filter((e) => e.key !== word.key),
                        }))
                      }
                    >
                      Throw away
                    </Button>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        <textarea
          id={WORDS_ID}
          ref={words}
          className="reply-words"
          aria-label="Your words for the Director"
          aria-describedby="reply-why"
          placeholder={
            choices > 0 ? "Keep, change or mix. In your words." : "What to keep, what to change."
          }
          rows={1}
          maxLength={ROOM_TEXT_MAX}
          value={draft.note}
          onChange={(event) => {
            const note = event.target.value;
            onDraft((d) => ({ ...d, note }));
          }}
        />
        <div className="reply-keys">
          <Button
            className="reply-change"
            disabled={off}
            aria-describedby="reply-why"
            onClick={change}
          >
            Change this
          </Button>
          {!finished && (
            <Button
              variant="decide"
              className="reply-yes"
              disabled={off || lacks.yes !== undefined}
              aria-describedby="reply-why"
              onClick={() => onSend("approve")}
            >
              {picked ? "Yes, this one" : "Yes"}
            </Button>
          )}
          {finished && lacks.change !== undefined && (
            <Button variant="quiet" onClick={finished.onLeave}>
              Leave it as it is
            </Button>
          )}
        </div>
        <p id="reply-why" className="reply-why" role="status">
          {why}
        </p>
      </div>
    </form>
  );
}

/** What he sent, word for word. */
export function Said(props: {
  decision: Decision;
  /** The title of his pick. */
  picked: string | undefined;
  notes: readonly Note[];
  place(note: Note): string | undefined;
  /** The answer was just given on this screen. */
  fresh: boolean;
  children?: ReactNode;
}) {
  const { decision, picked, notes, place, fresh } = props;
  const stamp = useRef<HTMLParagraphElement>(null);
  // The form left with the focus in it.
  useEffect(() => {
    if (fresh) stamp.current?.focus({ preventScroll: true });
  }, [fresh]);
  const { verdict, note, at, from, brought } = decision;
  return (
    <section className="reply" aria-label="What you answered">
      <div className="reply-inner said-inner">
        <p className="said-head" ref={stamp} id={SAID_ID} tabIndex={-1}>
          <span className="verdict" data-verdict={verdict} aria-hidden="true">
            {verdict === "approve" ? "Yes" : "Change"}
          </span>
          <span className="said-where">
            {answered(decision)}
            <span className="muted said-when">{when(at)}</span>
          </span>
        </p>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long words scroll */}
        <div className="said-words" tabIndex={0}>
          {picked && (
            <p>
              {from === "chat" ? "The Director understood: " : "You picked: "}
              <strong className="picked">{picked}</strong>
            </p>
          )}
          {note && (
            <blockquote className="said" dir="auto">
              {note}
            </blockquote>
          )}
          {!note && !picked && notes.length === 0 && !brought && (
            <p className="muted">Without words.</p>
          )}
          {notes.length > 0 && (
            <ul className="said-notes" aria-label="Your notes">
              {notes.map((one) => (
                <li key={one.id} dir="auto">
                  <span className="muted">{place(one) ?? "Note"}</span> {one.text}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="said-next">{props.children}</div>
      </div>
    </section>
  );
}

/** The day and the minute: a second says nothing to the owner. */
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
