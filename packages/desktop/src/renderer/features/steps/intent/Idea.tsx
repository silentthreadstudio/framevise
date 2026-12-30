/** His idea: two lines of it, and all of it in the same place when he asks. */
import { useLayoutEffect, useRef, useState } from "react";

/** Longer than this it takes more than its two lines, as far as nothing has been measured. */
const TWO_LINES = 110;

export function Idea({ text, name }: { text: string; name?: string }) {
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(text.length > TWO_LINES);
  const words = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words are measured anew
  useLayoutEffect(() => {
    const at = words.current;
    if (!at || all) return;
    const look = () => setLong(at.scrollHeight > at.clientHeight + 1);
    look();
    const size = new ResizeObserver(look);
    size.observe(at);
    return () => size.disconnect();
  }, [text, all]);
  return (
    <div className="see-idea">
      <p dir="auto" data-all={all ? "" : undefined}>
        <span ref={words}>
          {name && <b>{name} </b>}
          {text}
        </span>
      </p>
      {(long || all) && (
        <button
          type="button"
          className="bare part-more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Read less" : "Read it all"}
        </button>
      )}
    </div>
  );
}
