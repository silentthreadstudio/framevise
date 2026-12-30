/** Words to take along, whole and never cut, with a button that says when they are copied. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";

/** So long the button says that it is done. */
const SAID_MS = 4_000;

/** A command in its words, none of which is broken over two lines. */
const whole = (text: string) =>
  text.split(/( +)/).map((word, at) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: the same word may stand in it twice
    word.trim() ? <span key={at}>{word}</span> : word,
  );

export function Snippet(props: {
  text: string;
  /** What it is, for who does not see it: "the command". */
  what: string;
  /** Words for the chat are set as words; a command as a command. */
  words?: boolean;
  /** Copying it is what the page is for. */
  go?: boolean;
}) {
  const { text, what, words, go } = props;
  const [state, setState] = useState<"done" | "by-hand">();
  const box = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another text is not copied yet
  useEffect(() => setState(undefined), [text]);
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(setState, SAID_MS, undefined);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setState("done"),
      () => {
        // It is marked for him, and he copies it himself.
        if (box.current) getSelection()?.selectAllChildren(box.current);
        setState("by-hand");
      },
    );
  return (
    <div className="snippet" data-words={words ? "" : undefined}>
      <code ref={box}>{words ? text : whole(text)}</code>
      <button
        type="button"
        className="bare home-key"
        aria-label={state === "done" ? undefined : `Copy ${what}`}
        data-done={state === "done" ? "" : undefined}
        data-tone={go && state !== "done" ? "go" : undefined}
        onClick={copy}
      >
        <Icon name={state === "done" ? "done" : "copy"} />
        {state === "done" ? "Copied" : "Copy"}
      </button>
      <p className={state === "by-hand" ? "snippet-hand" : "sr-only"} role="status">
        {state === "done"
          ? `Copied ${what}.`
          : state === "by-hand"
            ? "It is marked. Press Command C."
            : ""}
      </p>
    </div>
  );
}
