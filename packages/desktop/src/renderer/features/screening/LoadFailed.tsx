/** In the picture's place when its file did not load: what happened, and what to do about it. */
import { useLayoutEffect, useRef } from "react";
import { Button, Icon } from "../../shared/ui/index.ts";

export function LoadFailed(props: {
  /** What the player found: not read, not whole, or read and not drawn. */
  found: "failed" | "short" | "unshown";
  /** What did not come, as the owner calls it: "rough cut", "finished film". */
  what: string;
  /** Why Approve waits, or what was said in its stead; absent once the gate is decided. */
  approve: string | undefined;
  /** Given while loading the files again may help, or is under way. */
  again?: { busy: boolean; onPress(): void };
}) {
  const { found, what, approve, again } = props;
  const root = useRef<HTMLDivElement>(null);
  // It leaves with the focus in it when the file arrives: the player takes it.
  useLayoutEffect(() => {
    const panel = root.current;
    return () => {
      if (!panel?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        const to = document.querySelector<HTMLElement>(".viewer .play:not(:disabled)");
        (to ?? document.querySelector<HTMLElement>(".viewer h1"))?.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <div className="load-failed" ref={root}>
      <h2>
        <Icon name="alert" />
        {found === "unshown" ? "The picture did not show" : "The picture did not load"}
      </h2>
      <p>
        {found === "short"
          ? `The ${what} is not all there, or it is still being written.`
          : `The ${what} is still on your Mac, but this window could not ${
              found === "unshown" ? "show" : "read"
            } it.`}
      </p>
      {approve && <p className="muted">{approve}</p>}
      {again && (
        // Stays on screen, and keeps the focus, while what it asked for is on its way.
        <Button
          large
          className="load-it"
          aria-disabled={again.busy || undefined}
          onClick={again.busy ? undefined : again.onPress}
        >
          <Icon name="reload" />
          {again.busy ? "Loading it again" : "Load it again"}
        </Button>
      )}
      <p className="muted">If it fails twice, ask your agent to make the {what} again.</p>
    </div>
  );
}
