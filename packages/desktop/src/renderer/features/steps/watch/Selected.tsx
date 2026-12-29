/** The second he stands on, for the bar: its picture and its time, drawn as the clip goes. */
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

/** The picture of the large clip, small. */
export function Small({ clips, path }: { clips: Clips; path: string | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  usePaint(clips.group, () => {
    const draw = () => {
      const clip = document.querySelector<HTMLVideoElement>(
        `.see-card video[data-path="${CSS.escape(path ?? "")}"]`,
      );
      const on = canvas.current?.getContext("2d");
      if (!clip?.videoWidth || !on || !canvas.current) return;
      on.drawImage(clip, 0, 0, canvas.current.width, canvas.current.height);
    };
    draw();
    // A jump shows its picture a moment later.
    setTimeout(draw, 140);
  });
  return <canvas ref={canvas} width={160} height={90} />;
}
