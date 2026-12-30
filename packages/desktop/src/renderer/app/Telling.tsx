/**
 * A picture that shows something: a still, or the frame of a clip near its middle. A frame of one
 * colour, or one that lies on a screen colour, is passed over for another moment of the clip.
 */
import { useState } from "react";
import { focusOf } from "./focus.ts";

/** What part of a clip is looked at, in this order. */
const MOMENTS = [0.5, 0.34, 0.66, 0.27, 0.8, 0.15, 0.05];

export function Telling(props: {
  src: string;
  clip?: { seconds?: number | undefined } | undefined;
  /** It is to be seen whole, so nothing of it is cut. */
  whole?: boolean;
  /** It did not load, or it shows nothing: said once. */
  onNothing(): void;
}) {
  const { src, clip, whole, onNothing } = props;
  const [at, setAt] = useState<string>();
  const [moment, setMoment] = useState(0);
  /** Cuts what has arrived; false where there is nothing to see in it. */
  const cut = (seen: HTMLImageElement | HTMLVideoElement): boolean => {
    const frame = seen.parentElement;
    const ratio = frame?.clientHeight ? frame.clientWidth / frame.clientHeight : 2;
    const focus = focusOf(seen, ratio);
    if (focus) setAt(whole ? "50% 50%" : `${focus.x}% ${focus.y}%`);
    return focus !== undefined;
  };
  // Not shown before it is cut: it does not jump.
  const style = at === undefined ? { opacity: 0 } : { objectPosition: at };
  const seek = (video: HTMLVideoElement, which: number) => {
    const seconds = clip?.seconds ?? video.duration;
    if (Number.isFinite(seconds)) video.currentTime = seconds * (MOMENTS[which] ?? 0.5);
  };
  return clip ? (
    <video
      src={src}
      style={style}
      crossOrigin="anonymous"
      muted
      preload="auto"
      tabIndex={-1}
      aria-hidden="true"
      onLoadedData={({ currentTarget }) => seek(currentTarget, 0)}
      onSeeked={({ currentTarget }) => {
        if (cut(currentTarget)) return;
        if (moment + 1 >= MOMENTS.length) return onNothing();
        setMoment(moment + 1);
        seek(currentTarget, moment + 1);
      }}
      onError={onNothing}
    />
  ) : (
    <img
      src={src}
      style={style}
      crossOrigin="anonymous"
      alt=""
      draggable={false}
      onLoad={({ currentTarget }) => {
        if (!cut(currentTarget)) onNothing();
      }}
      onError={onNothing}
    />
  );
}
