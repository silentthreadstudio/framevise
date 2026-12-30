/** The second he stands on, drawn as the clip goes. */
import { useRef } from "react";
import { usePaint } from "../../../shared/player/use-transport.ts";
import { clock } from "../../../shared/words.ts";
import type { Clips } from "../use-clips.tsx";

export function Now({ clips }: { clips: Clips }) {
  const out = useRef<HTMLSpanElement>(null);
  usePaint(clips.group, ({ wanted, frames }) => {
    if (out.current) out.current.textContent = clock(frames > 0 ? wanted / clips.group.rate() : 0);
  });
  return <span ref={out} />;
}
