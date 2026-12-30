/** Whether the window is as a media query says, told again when that changes. */
import { useCallback, useSyncExternalStore } from "react";

export function useMatch(query: string): boolean {
  const hear = useCallback(
    (changed: () => void) => {
      const at = matchMedia(query);
      at.addEventListener("change", changed);
      return () => at.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(
    hear,
    () => matchMedia(query).matches,
    () => false,
  );
}
