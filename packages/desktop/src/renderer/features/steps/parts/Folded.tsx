/** Words of his in the talk. Long ones start short, so that what was answered is in sight. */
import { useId, useLayoutEffect, useRef, useState } from "react";

/** So many lines are seen of long words. */
const LINES = 6;
/** With one or two more than that they are seen whole: a button takes a line itself. */
const LONG = LINES + 2.5;

export function Folded(props: { text: string /** He opens or shuts it. */; onFold(): void }) {
  const { text, onFold } = props;
  const words = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are measured anew
  useLayoutEffect(() => {
    const at = words.current;
    if (!at) return;
    const look = () =>
      setLong(at.scrollHeight > LONG * Number.parseFloat(getComputedStyle(at).lineHeight));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(at);
    return () => watch.disconnect();
  }, [text]);
  return (
    <>
      <p
        ref={words}
        id={id}
        className="mine-text"
        data-short={long && !open ? "" : undefined}
        style={{ "--lines": LINES } as React.CSSProperties}
        dir="auto"
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          className="bare mine-more"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            onFold();
            setOpen(!open);
          }}
        >
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}
