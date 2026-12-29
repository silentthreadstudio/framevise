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

/** The picture of the large clip, small: the one it rests on, until he plays it. */
export function Small({
  clips,
  path,
  rest,
}: {
  clips: Clips;
  path: string | undefined;
  rest?: string | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  usePaint(clips.group, () => {
    const draw = () => {
      const clip = document.querySelector<HTMLVideoElement>(
        `.see-card video[data-path="${CSS.escape(path ?? "")}"]`,
      );
      const small = canvas.current;
      if (!clip?.videoWidth || !small) return;
      // Of the clip's own shape: a tall film is not squeezed into a wide one.
      const wide = Math.round((small.height * clip.videoWidth) / clip.videoHeight);
      if (small.width !== wide) small.width = wide;
      small.getContext("2d")?.drawImage(clip, 0, 0, small.width, small.height);
    };
    draw();
    // A jump shows its picture a moment later.
    setTimeout(draw, 140);
  });
  return (
    <>
      {rest && (
        <video
          src={rest}
          crossOrigin="anonymous"
          muted
          preload="auto"
          tabIndex={-1}
          aria-hidden="true"
        />
      )}
      <canvas ref={canvas} width={160} height={90} hidden={rest !== undefined} />
    </>
  );
}
