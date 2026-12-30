/**
 * A clip small: a frame of its middle that shows something, and the key that plays it right there,
 * with its sound. One plays at a time.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Telling } from "../../../shared/ui/Telling.tsx";

/** The picture alone, with the sign that it moves. */
export function ClipStill(props: { url: string; seconds?: number | undefined; sign?: boolean }) {
  const { url, seconds, sign } = props;
  const [none, setNone] = useState(false);
  return (
    <span className="clip-still">
      {none ? (
        // Of one colour from end to end: its own picture, and not a hole.
        <video
          src={`${url}#t=${(seconds ?? 0) / 2}`}
          crossOrigin="anonymous"
          muted
          tabIndex={-1}
          onError={reload}
        />
      ) : (
        <Telling key={url} src={url} clip={{ seconds }} onNothing={() => setNone(true)} />
      )}
      {sign && (
        <span className="clip-sign" aria-hidden="true">
          <Icon name="play" />
        </span>
      )}
    </span>
  );
}

/** Over the picture: it plays there, and the still comes back at its end. */
export function PlayHere({ url, name }: { url: string; name: string }) {
  const tag = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!on) return;
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) other.pause();
    tag.current?.play().catch(() => setOn(false));
  }, [on]);
  return (
    <>
      {on && (
        // biome-ignore lint/a11y/useMediaCaption: a test of the team, with its name under it
        <video
          ref={tag}
          className="clip-here"
          src={url}
          crossOrigin="anonymous"
          playsInline
          disablePictureInPicture
          tabIndex={-1}
          aria-hidden="true"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setOn(false)}
          onError={() => setOn(false)}
        />
      )}
      <button
        type="button"
        className="bare clip-key"
        data-playing={playing ? "" : undefined}
        aria-label={`${playing ? "Stop" : "Play"} ${name}`}
        title={playing ? "Stop" : "Play"}
        onClick={() => {
          const clip = tag.current;
          if (!on || !clip) return setOn(true);
          if (!clip.paused) return clip.pause();
          for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
            if (other !== clip) other.pause();
          }
          clip.play().catch(() => setOn(false));
        }}
      >
        <Icon name={playing ? "pause" : "play"} />
      </button>
    </>
  );
}
