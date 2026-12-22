/** A review that is not on screen yet, or cannot be: a title, what is so, and the ways on. */
import { type ReactNode, useEffect, useRef } from "react";

export function Waiting(props: {
  film: string;
  title: string;
  /** The film is said above the card's text: not for a link that leads nowhere. */
  named: boolean;
  children: ReactNode;
  onOpen?: ((gateId: string | null) => void) | undefined;
  /** Asks the engine for the gate again. */
  again?: { busy: boolean; onPress(): void };
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="films">
      <h1 ref={heading} tabIndex={-1}>
        {props.title}
      </h1>
      <div className="empty-card">
        {props.named && <p className="muted">{props.film}</p>}
        <div role="status">{props.children}</div>
        {props.again && (
          <button
            type="button"
            className="primary"
            aria-disabled={props.again.busy || undefined}
            onClick={props.again.busy ? undefined : props.again.onPress}
          >
            Try again
          </button>
        )}
        <button type="button" onClick={() => props.onOpen?.(null)}>
          Back to all films
        </button>
      </div>
    </main>
  );
}
