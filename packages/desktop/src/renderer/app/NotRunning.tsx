/**
 * The screen for when no engine answers: what that means, and one button that starts it. It lies
 * over the screen that was up, which keeps what was typed there and comes back by itself.
 */
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../shared/ui/index.ts";

/** What to run by hand: any command in a film's folder starts the engine. */
export const START_BY_HAND = "framevise status";

/** How long an engine that was started has to be found before the button is offered again. */
const FOUND_MS = 8_000;

export function NotRunning({
  stopped,
  start,
}: {
  /** It ran while this window was open, and stopped. */
  stopped: boolean;
  start: () => Promise<boolean>;
}) {
  const [asked, setAsked] = useState<"no" | "starting" | "failed">("no");
  const [copied, setCopied] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const before = document.activeElement;
    // What plays under this screen would be heard and not seen.
    for (const media of document.querySelectorAll<HTMLMediaElement>("video, audio")) media.pause();
    heading.current?.focus({ preventScroll: true });
    return () => {
      clearTimeout(timer.current);
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);

  const ask = async () => {
    setAsked("starting");
    setCopied("");
    const started = await start().catch(() => false);
    if (!started) return setAsked("failed");
    timer.current = setTimeout(() => setAsked("no"), FOUND_MS);
  };
  const copy = () =>
    navigator.clipboard.writeText(START_BY_HAND).then(
      () => setCopied("Copied."),
      () => setCopied("Select the line and press Command-C."),
    );

  return (
    // Keys pressed here are not the player's underneath.
    <main className="not-running" onKeyDown={(event) => event.stopPropagation()}>
      <div>
        <Icon name="alert" />
        <h1 ref={heading} tabIndex={-1}>
          {stopped ? "framevise has stopped" : "framevise is not running"}
        </h1>
        <p>
          This window only shows your films. A second part of framevise, working out of sight, keeps
          them and renders them. That part is not running.
        </p>
        <p className="muted">
          Your films, your approvals and the notes you have not sent are all kept.
          {stopped && " Anything that was rendering has stopped."}
        </p>
        <section aria-labelledby="start-it">
          <h2 id="start-it">Start it, and your films come back here by themselves</h2>
          <Button
            variant="light"
            large
            aria-disabled={asked === "starting" || undefined}
            onClick={asked === "starting" ? undefined : ask}
          >
            {asked === "starting" ? "Starting framevise" : "Start framevise"}
          </Button>
          {asked === "failed" && (
            <div className="by-hand" role="alert">
              <p>
                <strong>framevise did not start.</strong> To start it yourself, open Terminal in a
                film's folder and run this. This window then connects by itself.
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
