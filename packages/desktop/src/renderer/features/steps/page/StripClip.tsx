/** A clip in a small place, playing along with the large one: without sound, and nothing to press. */
import { useEffect, useRef } from "react";
import type { Group } from "../../../shared/player/group.ts";
import { reload } from "../../../shared/ui/loads.ts";

/** Further off than this, in seconds, it jumps to where the large one is. */
const FAR = 0.25;

export function StripClip({ src, group, at = 0 }: { src: string; group: Group; at?: number }) {
  const clip = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const follow = () => {
      const tag = clip.current;
      if (!tag) return;
      const { playing, wanted } = group.current();
      const second = wanted > 0 || playing ? wanted / group.rate() : at;
      const to = Math.min(second, Math.max(0, (tag.duration || second) - 0.05));
      if (!playing) {
        tag.pause();
        if (Math.abs(tag.currentTime - to) > 0.02) tag.currentTime = to;
        return;
      }
      if (tag.paused) tag.play().catch(() => {});
      if (Math.abs(tag.currentTime - to) > FAR) tag.currentTime = to;
    };
    const tag = clip.current;
    tag?.addEventListener("loadedmetadata", follow);
    follow();
    const off = group.subscribe(follow);
    return () => {
      tag?.removeEventListener("loadedmetadata", follow);
      off();
    };
  }, [group, at]);
  return (
    <video
      ref={clip}
      src={src}
      crossOrigin="anonymous"
      muted
      playsInline
      preload="auto"
      tabIndex={-1}
      aria-hidden="true"
      onError={reload}
    />
  );
}
