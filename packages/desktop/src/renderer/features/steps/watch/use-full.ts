/**
 * The picture fills the screen, with the player over its foot while he moves the pointer. The page
 * gives way by its own layout, so that it is as large as the window even where the system says no.
 */
import { useEffect, useState } from "react";

/** So long after the last movement the player goes away. */
const REST_MS = 2200;

export function useFull(): { on: boolean; toggle(): void } {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.dataset.full = "";
    root.requestFullscreen?.().catch(() => {});
    let rest: ReturnType<typeof setTimeout>;
    const moved = () => {
      delete root.dataset.rests;
      clearTimeout(rest);
      rest = setTimeout(() => {
        root.dataset.rests = "";
      }, REST_MS);
    };
    moved();
    const left = () => {
      if (!document.fullscreenElement) setOn(false);
    };
    // The system takes Escape itself; where it did not make it full, the page does.
    const key = (event: KeyboardEvent) => {
      moved();
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOn(false);
    };
    document.addEventListener("fullscreenchange", left);
    addEventListener("pointermove", moved);
    addEventListener("keydown", key, true);
    return () => {
      clearTimeout(rest);
      document.removeEventListener("fullscreenchange", left);
      removeEventListener("pointermove", moved);
      removeEventListener("keydown", key, true);
      delete root.dataset.full;
      delete root.dataset.rests;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [on]);
  return { on, toggle: () => setOn(!on) };
}
