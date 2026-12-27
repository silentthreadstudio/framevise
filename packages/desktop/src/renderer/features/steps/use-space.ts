/** Space plays and stops what is large, unless he is on something of his own. */
import { type RefObject, useEffect, useRef } from "react";

export function useSpace(toggle: () => void) {
  const now: RefObject<() => void> = useRef(toggle);
  now.current = toggle;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== " " || event.defaultPrevented) return;
      if ((event.target as HTMLElement).closest("textarea, input, select, button, a")) return;
      event.preventDefault();
      now.current();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
}
