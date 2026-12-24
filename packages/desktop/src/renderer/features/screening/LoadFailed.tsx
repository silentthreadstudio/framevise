/** In the picture's place when its file did not load or is not there: what to do about it. */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { Button, Icon } from "../../shared/ui/index.ts";

/** A panel that leaves with the focus in it, when its file arrives: the player takes it. */
function usePlayerTakesFocus(root: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const panel = root.current;
    return () => {
      if (!panel?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        const to = document.querySelector<HTMLElement>(".viewer .play:not(:disabled)");
        (to ?? document.querySelector<HTMLElement>(".viewer h1"))?.focus({ preventScroll: true });
      });
    };
  }, [root]);
}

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
  usePlayerTakesFocus(root);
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

/** No file of this format is there: said, with a way to look again once it has been put back. */
export function Missing(props: {
  format: string | undefined;
  again?: { busy: boolean; onPress(): void };
}) {
  const { again } = props;
  const root = useRef<HTMLDivElement>(null);
  usePlayerTakesFocus(root);
  return (
    <div className="absent" ref={root}>
      <p className="missing">No {props.format} file to show.</p>
      {again && (
        <Button
          aria-disabled={again.busy || undefined}
          onClick={(event) => {
            // The picture's place plays and pauses on a click: this one is the button's.
            event.stopPropagation();
            if (!again.busy) again.onPress();
          }}
        >
          Load it again
        </Button>
      )}
    </div>
  );
}
