/** Keys 1 to 9 pick one of the cards on screen. */
import { type RefObject, useEffect, useRef } from "react";

/** The id of a card's own button to pick it. */
export const pickId = (id: string) => `pick-${id}`;

export function useNumberKeys(
  list: RefObject<HTMLElement | null>,
  ids: readonly string[],
  /** Absent once the choice is made. */
  onPick: ((id: string) => void) | undefined,
): void {
  const keys = useRef({ ids, onPick });
  keys.current = { ids, onPick };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { ids, onPick } = keys.current;
      const id = ids[Number(event.key) - 1];
      if (!onPick || !id || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement;
      // A digit typed into a note is a digit; a screen that is shut takes no keys.
      if (
        target.closest("textarea, input:not([type=range]), select") ||
        list.current?.closest("[inert]")
      )
        return;
      event.preventDefault();
      onPick(id);
      // Focus goes with the pick, so the card is brought into view and read out.
      document.getElementById(pickId(id))?.focus();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [list]);
}
