/** The Director's words over what he made. Long ones start short: what was made comes first. */
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "../../shared/review/Markdown.tsx";
import { Button } from "../../shared/ui/index.ts";

export function Say({ text }: { text: string }) {
  const words = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const element = words.current;
    if (!element || open) return;
    const look = () => setLong(element.scrollHeight > element.clientHeight + 4);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    return () => watch.disconnect();
  }, [open]);
  return (
    <div className="say">
      <div
        ref={words}
        id={id}
        className="say-words"
        data-short={open ? undefined : ""}
        data-cut={long && !open ? "" : undefined}
        dir="auto"
      >
        <Markdown text={text} rich />
      </div>
      {(long || open) && (
        <Button
          variant="quiet"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Read all"}
        </Button>
      )}
    </div>
  );
}
