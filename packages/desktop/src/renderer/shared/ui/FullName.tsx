/**
 * A name that is cut short is read in full where the pointer or the keyboard stands on it, without
 * opening anything: put `data-full` on what is pointed at, and `data-cut` or a clamp on its words.
 * One of these is enough for a screen.
 */
import { useEffect, useState } from "react";

/** The words that may be cut, under what was pointed at. */
const WORDS = "[data-cut], .strip-title, .tile-name";

const isCut = (of: Element) =>
  of.scrollHeight > of.clientHeight + 1 || of.scrollWidth > of.clientWidth + 1;

/** How far the words stay from the window's edge. */
const EDGE = 12;
const WIDTH = 320;

export function FullName() {
  const [shown, setShown] = useState<{ text: string; left: number; bottom: number }>();
  useEffect(() => {
    const show = (event: Event) => {
      const on = (event.target as Element).closest?.<HTMLElement>("[data-full]");
      const words = on && (on.matches(WORDS) ? on : on.querySelector(WORDS));
      const text = on?.dataset.full;
      if (!on || !words || !text || !isCut(words)) return setShown(undefined);
      const at = on.getBoundingClientRect();
      const left = Math.min(Math.max(at.left, EDGE), innerWidth - WIDTH - EDGE);
      setShown({ text, left, bottom: innerHeight - at.top + 10 });
    };
    const hide = () => setShown(undefined);
    const onEscape = (event: KeyboardEvent) => event.key === "Escape" && hide();
    addEventListener("pointerover", show);
    addEventListener("focusin", show);
    addEventListener("focusout", hide);
    addEventListener("scroll", hide, true);
    addEventListener("keydown", onEscape);
    return () => {
      removeEventListener("pointerover", show);
      removeEventListener("focusin", show);
      removeEventListener("focusout", hide);
      removeEventListener("scroll", hide, true);
      removeEventListener("keydown", onEscape);
    };
  }, []);
  // It is the same words that are read out on what has the keyboard, so it is not said twice.
  return (
    shown && (
      <div
        className="full-name"
        aria-hidden="true"
        dir="auto"
        style={{ left: shown.left, bottom: shown.bottom, maxWidth: WIDTH }}
      >
        {shown.text}
      </div>
    )
  );
}
