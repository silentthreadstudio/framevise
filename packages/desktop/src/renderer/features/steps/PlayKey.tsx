/** Plays a short sound, one at a time, so that two are compared and never mixed. */
import { useRef, useState } from "react";
import { Play } from "../../shared/ui/index.ts";

const BARS = [7, 13, 5, 17, 11, 19, 9, 15, 6];

export function PlayKey(props: {
  url: string;
  name: string;
  wave?: boolean;
  /** How much of it was heard, from 0 to 1, for as long as it plays. */
  onHeard?: (share: number | undefined) => void;
}) {
  const { url, name, wave, onHeard } = props;
  const element = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const toggle = () => {
    const tag = element.current;
    if (!tag) return;
    if (!tag.paused) return tag.pause();
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) other.pause();
    tag.currentTime = 0;
    tag.play().catch(() => setPlaying(false));
  };
  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: a voice or a song, with its name beside it */}
      <audio
        ref={element}
        src={url}
        crossOrigin="anonymous"
        preload="metadata"
        onPlay={() => {
          setPlaying(true);
          onHeard?.(0);
        }}
        onPause={() => {
          setPlaying(false);
          onHeard?.(undefined);
        }}
        onTimeUpdate={({ currentTarget: { currentTime, duration, paused } }) => {
          const share = duration ? currentTime / duration : 0;
          setAt(share);
          if (!paused) onHeard?.(share);
        }}
        onLoadedMetadata={() => setFailed(false)}
        onError={() => setFailed(true)}
      />
      <Play
        className="play-key"
        name={name}
        playing={playing}
        title={failed ? "Did not load" : undefined}
        disabled={failed}
        onClick={toggle}
      />
      {wave && playing && (
        <svg className="wave" viewBox="0 0 46 20" aria-hidden="true">
          {BARS.map((h, i) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: nine bars, always the same
              key={i}
              d={`M${2 + i * 5.2} ${10 - h / 2}v${h}`}
              data-past={i / BARS.length <= at ? "" : undefined}
            />
          ))}
        </svg>
      )}
    </>
  );
}
