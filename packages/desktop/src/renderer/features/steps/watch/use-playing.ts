import { useEffect } from "react";

/** While a clip plays large the film strip at the top is small; the page under it stays. */
export function usePlayingStrip(playing: boolean): void {
  useEffect(() => {
    if (!playing) return;
    document.documentElement.dataset.playing = "";
    return () => {
      delete document.documentElement.dataset.playing;
    };
  }, [playing]);
}
