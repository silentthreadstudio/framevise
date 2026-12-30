import { useEffect } from "react";

/** While a clip plays large the page says so: nothing lies on the picture, and nothing takes it away. */
export function usePlayingMark(playing: boolean): void {
  useEffect(() => {
    if (!playing) return;
    document.documentElement.dataset.playing = "";
    return () => {
      delete document.documentElement.dataset.playing;
    };
  }, [playing]);
}
