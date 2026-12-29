/**
 * The songs of the plan, each a line of its own: he hears one at a time and takes one. While one
 * plays, the page is told its second, so that the drawing it has reached is seen.
 */
import { stamp } from "@framevise/spec";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Choose, Play } from "../../../shared/ui/index.ts";
import { fewer, useWave } from "../explore/media.ts";
import { useSpace } from "../use-space.ts";
import type { Song } from "./facts.ts";

/** How many bars a song is drawn with. */
const BARS = 72;

export function Songs(props: {
  songs: readonly Song[];
  /** The value that goes with a yes. */
  chosen: string | undefined;
  /** He took it himself; else it is the one that the plan came with. */
  mine: boolean;
  source: Source;
  version: string;
  /** Whether a file is there by now. */
  there(path: string): boolean;
  /** Whether a drawing is lit while one plays: only a song as long as the film says where it is. */
  lights: boolean;
  onChoose?: ((value: string) => void) | undefined;
  /** The second it has reached, and whether it goes on; none once it is over. */
  onSecond(song: Song, second: number | undefined, plays: boolean): void;
}) {
  const { songs, chosen, mine, source, version, there, lights, onChoose, onSecond } = props;
  const tags = useRef(new Map<string, HTMLAudioElement>());
  const toggle = (value: string | undefined) => {
    const tag = value === undefined ? undefined : tags.current.get(value);
    if (!tag) return;
    if (!tag.paused) return tag.pause();
    for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
      if (other !== tag) other.pause();
    }
    // The others begin again when he comes back to them.
    for (const other of tags.current.values()) if (other !== tag) other.currentTime = 0;
    if (tag.ended) tag.currentTime = 0;
    tag.play().catch(() => {});
  };
  useSpace(() => {
    const plays = [...tags.current].find(([, tag]) => !tag.paused)?.[0];
    toggle(plays ?? chosen ?? songs[0]?.value);
  });
  const several = songs.filter(({ fixed }) => !fixed).length > 1;
  return (
    <section className="songs" aria-labelledby="songs">
      <h2 id="songs">{several ? "Which song?" : songs[0]?.fixed ? "The sound" : "The song"}</h2>
      <p>
        {lights &&
          `Play ${songs.length > 1 ? "one" : "it"}: the drawing it has reached lights up. `}
        {several && onChoose && "Your choice goes with your yes."}
      </p>
      <ul>
        {songs.map((song) => (
          <SongLine
            // Once its file is there, it is a line anew, with a sound.
            key={`${song.value}-${song.file !== undefined && there(song.file)}`}
            {...{ song, source, version, onSecond }}
            ready={song.file !== undefined && there(song.file)}
            tags={tags}
            chosen={several && !song.fixed && song.value === chosen}
            says={mine ? "Your pick" : "Chosen"}
            onToggle={() => toggle(song.value)}
            onChoose={several && !song.fixed && onChoose ? () => onChoose(song.value) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}

function SongLine(props: {
  song: Song;
  ready: boolean;
  chosen: boolean;
  says: string;
  source: Source;
  version: string;
  tags: RefObject<Map<string, HTMLAudioElement>>;
  onToggle(): void;
  onChoose: (() => void) | undefined;
  onSecond(song: Song, second: number | undefined, plays: boolean): void;
}) {
  const { song, ready, chosen, says, source, version, tags, onToggle, onChoose, onSecond } = props;
  const { value, name, line, file } = song;
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState({ now: 0, all: 0 });
  const wave = useWave(source, ready && file ? { path: file } : undefined, version);
  const tell = useRef(onSecond);
  tell.current = onSecond;

  useEffect(() => {
    const tag = audio.current;
    if (!tag) return;
    const all = tags.current;
    all.set(value, tag);
    return () => {
      tag.pause();
      all.delete(value);
    };
  }, [value, tags]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: its words may change while it plays
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const look = () => {
      const tag = audio.current;
      if (tag) {
        setAt({ now: tag.currentTime, all: tag.duration || 0 });
        tell.current(song, tag.currentTime, true);
      }
      frame = requestAnimationFrame(look);
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      const tag = audio.current;
      tell.current(song, tag && !tag.ended ? tag.currentTime : undefined, false);
    };
  }, [playing]);

  const seen = () => {
    const tag = audio.current;
    if (tag) setAt({ now: tag.currentTime, all: tag.duration || 0 });
  };
  const share = at.all > 0 ? (at.now / at.all) * 100 : 0;
  return (
    <li className="song-one" data-chosen={chosen ? "" : undefined}>
      {ready && file && (
        // biome-ignore lint/a11y/useMediaCaption: a song, with its name beside it
        <audio
          ref={audio}
          src={source.client.mediaUrl(source.film, file, version)}
          crossOrigin="anonymous"
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={() => {
            setFailed(false);
            seen();
          }}
          onSeeked={seen}
          onError={() => setFailed(true)}
        />
      )}
      <Play name={name} playing={playing} disabled={!ready || failed} onClick={onToggle} />
      <span className="song-words" title={value}>
        <strong dir="auto">{name}</strong>
        <small dir="auto">
          {failed ? "It did not load" : ready || !file ? line : "It is not ready yet"}
        </small>
      </span>
      <Choose name={name} chosen={chosen} says={says} onChoose={onChoose} />
      {ready && !failed && (
        <span className="song-wave">
          <Bars of={wave} />
          <span style={{ clipPath: `inset(0 ${100 - share}% 0 0)` }} data-past="">
            <Bars of={wave} />
          </span>
          <input
            type="range"
            aria-label={`Go to a second of ${name}`}
            aria-valuetext={`${stamp(at.now)} of ${stamp(at.all)}`}
            min={0}
            max={at.all || 1}
            step={0.5}
            value={at.now}
            onChange={(event) => {
              const second = Number(event.target.value);
              if (audio.current) audio.current.currentTime = second;
              onSecond(song, second, playing);
            }}
          />
        </span>
      )}
    </li>
  );
}

/** The song's own loudness; a plain line until it is read. */
const Bars = ({ of }: { of: readonly number[] | undefined }) => (
  <svg viewBox={`0 0 ${BARS * 4} 24`} preserveAspectRatio="none" aria-hidden="true">
    {of ? (
      <path
        d={fewer(of, BARS)
          .map(
            (v, i) => `M${i * 4 + 2} ${12 - Math.max(0.5, v * 11)}V${12 + Math.max(0.5, v * 11)}`,
          )
          .join("")}
      />
    ) : (
      <path d={`M0 12H${BARS * 4}`} />
    )}
  </svg>
);
