/** A small button that copies a few words for the chat, and says so. */
import { useEffect, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";

/** So long the button says that it is done. */
const SAID_MS = 4_000;

export function CopyKey({ text }: { text: string }) {
  const [state, setState] = useState<"done" | "failed">();
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(setState, SAID_MS, undefined);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="bare copy-key"
      data-done={state === "done" ? "" : undefined}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState("done"),
          () => setState("failed"),
        )
      }
    >
      <Icon name={state === "done" ? "done" : "copy"} />
      <span role="status">
        {state === "done"
          ? "Copied"
          : state === "failed"
            ? "It could not be copied"
            : `Copy “${text}”`}
      </span>
    </button>
  );
}
