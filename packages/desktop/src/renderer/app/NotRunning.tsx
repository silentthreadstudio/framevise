/**
 * The screen for when no engine answers: what that means, and one button that starts it. It lies
 * over the screen that was up, which keeps what was typed there and comes back by itself. A
 * framevise that is there and does not answer has its own words, and the command at once.
 *
 * A built app starts its engine itself when it opens. It then says what is happening, and when that
 * failed why, with one button that tries again.
 */
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../shared/ui/index.ts";
import type { Start } from "./use-start.ts";

/** What to run by hand: any command in a film's folder starts the engine. */
export const START_BY_HAND = "framevise status";

/**
 * What main says on the page's address: `itself` for a built app, which starts its engine unasked, and
 * `none` when this app has no engine it could start.
 */
const appStarts = () => new URLSearchParams(globalThis.location?.search).get("start");

export function NotRunning({
  stopped,
  silent = false,
  asked,
  onStart,
  canStart = appStarts() !== "none",
  itself = appStarts() === "itself",
}: {
  /** It ran while this window was open, and stopped. */
  stopped: boolean;
  /** It is there and does not answer. */
  silent?: boolean;
  /** Where the last press of the button has got to. */
  asked: Start;
  onStart: () => void;
  /** Whether this app has an engine to start; without one there is no button. */
  canStart?: boolean;
  /** Whether this app starts its engine without being asked. */
  itself?: boolean;
}) {
  const [copied, setCopied] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    // What plays under this screen would be heard and not seen.
    for (const media of document.querySelectorAll<HTMLMediaElement>("video, audio")) media.pause();
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);

  // Main is already starting it, and this waits for the same start. One that ran and stopped may
  // have been stopped on purpose.
  const unasked = itself && !stopped && !silent && asked === "no";
  const first = useRef({ unasked, onStart });
  useEffect(() => {
    if (first.current.unasked) first.current.onStart();
  }, []);

  const starting = asked === "starting" || asked === "answered" || unasked;
  const failed = typeof asked === "object";
  // After a press its end is said aloud; on arrival the heading says it.
  const refused = asked === "silent" && silent;
  const byHand = failed || silent || !canStart;
  const ask = () => {
    setCopied("");
    onStart();
  };
  const copy = () =>
    navigator.clipboard.writeText(START_BY_HAND).then(
      () => setCopied("Copied."),
      () => setCopied("Select the line and press Command-C."),
    );

  if (itself && !silent && (starting || failed)) {
    return (
      <main className="not-running" onKeyDown={(event) => event.stopPropagation()}>
        <div>
          <h1 ref={heading} tabIndex={-1}>
            {failed ? "framevise did not start" : "Starting framevise"}
          </h1>
          {failed ? (
            <>
              <p role="alert">{asked.failed}</p>
              <div>
                <Button variant="light" large onClick={onStart}>
                  Try again
                </Button>
              </div>
            </>
          ) : (
            <p role="status">
              The first start after an install or an update can take a minute, because your Mac then
              checks all of framevise. Your films open by themselves.
            </p>
          )}
        </div>
      </main>
    );
  }

  return (
    // Keys pressed here are not the player's underneath.
    <main className="not-running" onKeyDown={(event) => event.stopPropagation()}>
      <div>
        <Icon name="alert" />
        {/* The screen may arrive already failed, which no alert announces: the heading says it. */}
        <h1 ref={heading} tabIndex={-1} aria-describedby={byHand ? "did-not-start" : undefined}>
          {silent
            ? "framevise is not answering"
            : stopped
              ? "framevise has stopped"
              : "framevise is not running"}
        </h1>
        <p>
          This window only shows your films. A second part of framevise, working out of sight, keeps
          them and renders them. That part{" "}
          {silent ? "is running, but does not answer" : "is not running"}.
        </p>
        <p className="muted">
          Your films, your approvals and the notes you have not sent are all kept.
          {stopped && " Anything that was rendering has stopped."}
        </p>
        <section aria-labelledby="start-it">
          <h2 id="start-it">
            {silent
              ? "When it answers, your films come back here by themselves"
              : canStart
                ? "Start it, and your films come back here by themselves"
                : "Any film starts it, and this window then finds it by itself"}
          </h2>
          {canStart ? (
            <Button
              variant="light"
              large
              aria-disabled={starting || undefined}
              onClick={starting ? undefined : ask}
            >
              {starting ? "Starting framevise" : "Start framevise"}
            </Button>
          ) : (
            !silent && (
              <p>
                This app cannot start framevise itself. If you have no film yet, open Claude Code or
                OpenCode in your films folder and ask for your first one.
              </p>
            )
          )}
          {byHand && (
            <div
              // A new element for each end of a press, so that it is announced.
              key={failed ? "failed" : refused ? "refused" : "there"}
              className="by-hand"
              role={failed || refused ? "alert" : undefined}
            >
              <p id="did-not-start">
                {silent ? (
                  failed ? (
                    <>
                      <strong>framevise did not start.</strong> Open Terminal in a film's folder and
                      run this. This window then connects by itself.
                    </>
                  ) : (
                    <>
                      <strong>{refused ? "Nothing new was started." : "Still nothing?"}</strong>{" "}
                      {refused && "framevise is still running and does not answer. "}
                      Restart your Mac. Then{canStart ? " press Start framevise, or" : ""} open
                      Terminal in a film's folder and run this.
                    </>
                  )
                ) : canStart ? (
                  <>
                    <strong>framevise did not start.</strong> If you have no film yet, open Claude
                    Code or OpenCode in your films folder and ask for your first one: that starts
                    framevise. With a film, open Terminal in its folder and run this. This window
                    then connects by itself.
                  </>
                ) : (
                  <>With a film, open Terminal in its folder and run this.</>
                )}
              </p>
              <div className="row">
                <pre>
                  <code>{START_BY_HAND}</code>
                </pre>
                <Button onClick={copy}>Copy command</Button>
                <p className="muted" role="status">
                  {copied}
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
