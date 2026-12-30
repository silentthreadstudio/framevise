/**
 * The one picture of a film: a still, or a frame from the middle of a clip. Where that frame is of
 * one colour, a fade or a pause, another moment of the clip stands.
 */
import { useState } from "react";
import type { Face } from "./face.ts";

/** Where in a clip it is looked, in this order. */
const MOMENTS = [0.5, 0.34, 0.66, 0.2, 0.8];
/** So small a copy is enough to see whether there is anything on it. */
const ACROSS = 24;
/** The least that its lightest and darkest differ. */
const DIFFERS = 24;

/** Whether there is something to see: a frame of one colour shows nothing. */
export function shows(greys: ArrayLike<number>): boolean {
  let low = 255;
  let high = 0;
  for (let i = 0; i < greys.length; i++) {
    low = Math.min(low, greys[i] ?? 0);
    high = Math.max(high, greys[i] ?? 0);
  }
  return high - low >= DIFFERS;
}

function empty(clip: HTMLVideoElement): boolean {
  const canvas = document.createElement("canvas");
  canvas.width = ACROSS;
  canvas.height = ACROSS;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  try {
    context.drawImage(clip, 0, 0, ACROSS, ACROSS);
    const { data } = context.getImageData(0, 0, ACROSS, ACROSS);
    return !shows(
      Array.from(
        { length: ACROSS * ACROSS },
        (_, i) => ((data[i * 4] ?? 0) + (data[i * 4 + 1] ?? 0) + (data[i * 4 + 2] ?? 0)) / 3,
      ),
    );
  } catch {
    return false;
  }
}

export function Still({ face, onNone }: { face: Face; onNone(): void }) {
  const [moment, setMoment] = useState(0);
  const [there, setThere] = useState(false);
  const style = there ? undefined : { opacity: 0 };
  if (!face.clip) {
    return (
      <img
        src={face.src}
        style={style}
        crossOrigin="anonymous"
        alt=""
        draggable={false}
        onLoad={() => setThere(true)}
        onError={onNone}
      />
    );
  }
  const seek = (clip: HTMLVideoElement, which: number) => {
    if (Number.isFinite(clip.duration)) clip.currentTime = clip.duration * (MOMENTS[which] ?? 0.5);
  };
  return (
    <video
      src={face.src}
      style={style}
      crossOrigin="anonymous"
      muted
      preload="auto"
      tabIndex={-1}
      aria-hidden="true"
      onLoadedData={({ currentTarget }) => moment === 0 && !there && seek(currentTarget, 0)}
      onSeeked={({ currentTarget }) => {
        if (there) return;
        // Nothing in it anywhere: the last one stands.
        if (!empty(currentTarget) || moment + 1 >= MOMENTS.length) return setThere(true);
        setMoment(moment + 1);
        seek(currentTarget, moment + 1);
      }}
      onError={onNone}
    />
  );
}
