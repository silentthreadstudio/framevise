/**
 * A box with more in it than shows says how many lines it holds back, so that nothing to know
 * before approving is gone without a sign.
 */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

/**
 * Lines of `box` that end below what shows of it, less the `covered` pixels its own count lies
 * over once the box scrolls.
 */
function below(box: HTMLElement, skip: string, covered: number): number {
  const under = box.scrollHeight > box.clientHeight ? covered : 0;
  const limit = box.getBoundingClientRect().bottom - under + 1;
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const middles: number[] = [];
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest(skip)) continue;
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      if (line.bottom > limit) middles.push((line.top + line.bottom) / 2);
    }
  }
  middles.sort((a, b) => a - b);
  // Words beside each other are one line.
  return middles.filter((y, i) => i === 0 || y - (middles[i - 1] as number) > 8).length;
}

/** How many lines of `box` are out of sight, counted again whenever it or what it holds changes. */
function useHidden(box: RefObject<HTMLElement | null>, skip: string, covered = 0): number {
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let due = 0;
    const count = () => {
      cancelAnimationFrame(due);
      due = requestAnimationFrame(() => setHidden(below(element, skip, covered)));
    };
    const size = new ResizeObserver(count);
    const watch = () => {
      size.disconnect();
      for (const held of [element, ...element.querySelectorAll("*")]) size.observe(held);
      count();
    };
    const changes = new MutationObserver(watch);
    changes.observe(element, { childList: true, subtree: true, characterData: true });
    element.addEventListener("scroll", count, { passive: true });
    watch();
    return () => {
      cancelAnimationFrame(due);
      size.disconnect();
      changes.disconnect();
      element.removeEventListener("scroll", count);
    };
  }, [box, skip, covered]);
  return hidden;
}

const said = (lines: number) => `${lines} more ${lines === 1 ? "line" : "lines"}`;

/**
 * The box across the top: its first lines, and the rest on request, over the picture and never in
 * its room.
 */
export function TopBox({ children }: { children: ReactNode }) {
  const lines = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The height the box had closed, which it keeps while open; undefined while closed. */
  const [kept, setKept] = useState<number>();
  const hidden = useHidden(lines, ".sr-only");
  const open = kept !== undefined;
  const show = () => setKept((last) => last ?? root.current?.offsetHeight);
  return (
    <div
      ref={root}
      className="bench-top"
      data-open={open ? "" : undefined}
      style={open ? { height: kept } : undefined}
    >
      <div className="top-panel">
        <section
          aria-label="Before you decide"
          ref={lines}
          id="top-lines"
          className="top-lines"
          // Focus that reaches what is out of sight opens the box round it.
          onFocus={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            if (event.target.getBoundingClientRect().bottom > box.bottom) show();
          }}
        >
          {children}
        </section>
        {(hidden > 0 || open) && (
          <button
            type="button"
            className="quiet more"
            aria-expanded={open}
            aria-controls="top-lines"
            onClick={() => {
              if (!open) return show();
              setKept(undefined);
              // Closed, it shows its first lines again: nothing is left above them unsaid.
              if (lines.current) lines.current.scrollTop = 0;
            }}
          >
            {open ? "Show less" : said(hidden)}
          </button>
        )}
      </div>
    </div>
  );
}

/** At the foot of a column that scrolls, when its last words are below what shows. */
export function MoreBelow({ column }: { column: RefObject<HTMLElement | null> }) {
  // What scrolls by itself inside the column shows its own bar; the count's own words are not held.
  const hidden = useHidden(column, ".sr-only, .decide-body, .more", 32);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const element = column.current;
    if (!element) return;
    const at = () => setScrolled(element.scrollTop > 0);
    element.addEventListener("scroll", at, { passive: true });
    return () => element.removeEventListener("scroll", at);
  }, [column]);
  if (hidden === 0 && !scrolled) return null;
  return (
    <button
      type="button"
      className="more"
      onClick={() => {
        const element = column.current;
        element?.scrollTo({ top: hidden > 0 ? element.scrollHeight : 0 });
      }}
    >
      {hidden > 0 ? said(hidden) : "Back to the top"}
    </button>
  );
}
