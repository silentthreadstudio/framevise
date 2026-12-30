/**
 * What there is to look at beside the words, whatever it is: sketches, inspiration, a gallery. One is
 * large and all of them are small, under it when they are wide and beside it when they are tall. It
 * always fits above the bar. One that is not made yet has its place already.
 */
import type { RoomFile } from "@framevise/spec";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { FileMedia, type Source } from "../../shared/review/Files.tsx";
import { shownAs } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";
import { reload } from "../../shared/ui/loads.ts";
import { Picture } from "../../shared/ui/Picture.tsx";
import { clock } from "../../shared/words.ts";
import { useSpace } from "./use-space.ts";

export interface StageItem {
  title: string;
  /** Absent until it is made. */
  file?: RoomFile | undefined;
  w?: number | undefined;
  h?: number | undefined;
  /** Names this version of a file that may still change. */
  version?: string | undefined;
}

/** Below this a picture is tall, and the small ones stand beside it. */
export const TALL = 1.2;

export function Stage(props: {
  items: readonly StageItem[];
  source: Source;
  /** The shape of a place that has no picture yet. */
  ratio: number;
  /** Cuts every picture to this shape, and says why. */
  cut?: { ratio: number; why: React.ReactNode } | undefined;
  /** What the place of a picture says until it is there. */
  empty: string;
  /** A clip plays as soon as it is large, with its keys under it. */
  plays?: boolean;
  /** Past the last picture, and before the first. */
  onBeyond?: ((by: number) => void) | undefined;
}) {
  const { items, source, cut, empty, plays = false, onBeyond } = props;
  const stage = useRef<HTMLElement>(null);
  const small = useRef<HTMLUListElement>(null);
  const [chosen, setChosen] = useState(0);
  const [loaded, setLoaded] = useState<number>();
  const now = Math.min(chosen, items.length - 1);
  const many = items.length > 1;
  /** Those with something to say. A bare place only keeps the room for what may come. */
  const known = items.filter(({ file, title }) => file || title).length;
  const first = items.find(({ w, h }) => w && h);
  const own = first?.w && first.h ? first.w / first.h : (loaded ?? props.ratio);
  const ratio = cut?.ratio ?? own;

  const go = useRef((_: number) => {});
  go.current = (by) => {
    if (onBeyond && !items[now + by]) onBeyond(by);
    else if (known > 1) setChosen((now + by + known) % known);
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!by || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const on = event.target as HTMLElement;
      if (on.closest("textarea, input, select, video, audio")) return;
      if (stage.current?.closest("[inert]")) return;
      event.preventDefault();
      go.current(by);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  useEffect(() => {
    // A clip that is no longer large goes on for nobody.
    const clips = stage.current?.querySelectorAll<HTMLVideoElement>("video:not([data-now])");
    for (const clip of clips ?? []) clip.pause();
    small.current?.children[now]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [now]);

  const large = items[now]?.file;
  const clip = plays && large && shownAs(large) === "video" ? large : undefined;
  const sized = {
    "--ratio": ratio,
    "--n": Math.min(items.length, 3),
  } as CSSProperties;
  return (
    <section ref={stage} className="sight" aria-label="Pictures">
      <div
        className="sight-in"
        style={sized}
        data-tall={ratio < TALL && !plays ? "" : undefined}
        data-one={many ? undefined : ""}
        data-more={items.length > 3 && !plays ? "" : undefined}
        data-plays={plays ? "" : undefined}
      >
        <div
          className="sight-big"
          onLoadCapture={({ target }) => {
            if (target instanceof HTMLImageElement && target.naturalHeight) {
              setLoaded((known) => known ?? target.naturalWidth / target.naturalHeight);
            }
          }}
        >
          {items.map((item, i) => {
            const mine = item.w && item.h ? item.w / item.h : own;
            return (
              <div
                // Its place in the row is what it is known by: the file may come later.
                // biome-ignore lint/suspicious/noArrayIndexKey: the places never change their order
                key={i}
                className="sight-one"
                data-now={i === now ? "" : undefined}
                data-fill={cut || Math.abs(mine / ratio - 1) < 0.06 ? "" : undefined}
                aria-hidden={i !== now}
              >
                {item.file && plays && shownAs(item.file) === "video" ? (
                  <Running
                    file={item.file}
                    url={source.client.mediaUrl(source.film, item.file.path, source.revision)}
                    name={item.title}
                    now={i === now}
                  />
                ) : item.file ? (
                  <FileMedia
                    file={item.file}
                    source={item.version ? { ...source, revision: item.version } : source}
                    alt={item.title}
                  />
                ) : (
                  <p>{empty}</p>
                )}
              </div>
            );
          })}
          {cut && <p className="sight-cut">{cut.why}</p>}
          {(known > 1 || onBeyond) && (
            <>
              <Button
                className="sight-key"
                aria-label={onBeyond ? "Before" : "Picture before"}
                onClick={() => go.current(-1)}
              >
                <Icon name="left" />
              </Button>
              <Button
                className="sight-key"
                aria-label={onBeyond ? "Next" : "Next picture"}
                onClick={() => go.current(1)}
              >
                <Icon name="right" />
              </Button>
            </>
          )}
          {!many && !cut && items[0]?.title && (
            <span className="sight-name" dir="auto">
              {items[0].title}
            </span>
          )}
        </div>
        {plays && (
          <div className="sight-keys">{clip && <Keys key={clip.path} stage={stage} />}</div>
        )}
        {many && (
          <ul ref={small} className="sight-small">
            {items.map((item, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the places never change their order
              <li key={i}>
                {i < known && (
                  <button
                    type="button"
                    className="bare"
                    aria-current={i === now ? "true" : undefined}
                    onClick={() => setChosen(i)}
                  >
                    {item.file && <Small item={item} file={item.file} source={source} />}
                    {item.title && (
                      <span className="sight-name" dir="auto">
                        {item.title}
                      </span>
                    )}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** A clip that starts by itself: he opened it to see it. */
function Running(props: { file: RoomFile; url: string; name: string; now: boolean }) {
  const { url, name, now } = props;
  const clip = useRef<HTMLVideoElement>(null);
  const toggle = () => {
    const tag = clip.current;
    if (tag?.paused) tag.play().catch(() => {});
    else tag?.pause();
  };
  useEffect(() => {
    if (now && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      clip.current?.play().catch(() => {});
    }
  }, [now]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: what was found is shown as it is
    <video
      ref={clip}
      src={url}
      crossOrigin="anonymous"
      loop
      playsInline
      disablePictureInPicture
      aria-label={name}
      data-now={now ? "" : undefined}
      onClick={toggle}
      onError={reload}
    />
  );
}

/** Plays, stops and moves the clip that is large. */
function Keys({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const [at, setAt] = useState({ now: 0, length: 0, playing: false });
  const clip = () => stage.current?.querySelector<HTMLVideoElement>("video[data-now]") ?? undefined;
  const clipNow = useRef(clip);
  clipNow.current = clip;
  useEffect(() => {
    const tag = clipNow.current();
    if (!tag) return;
    const look = () =>
      setAt({
        now: tag.currentTime,
        length: Number.isFinite(tag.duration) ? tag.duration : 0,
        playing: !tag.paused,
      });
    look();
    const told = ["play", "pause", "timeupdate", "loadedmetadata", "seeking"];
    for (const one of told) tag.addEventListener(one, look);
    return () => {
      for (const one of told) tag.removeEventListener(one, look);
    };
  }, []);
  const toggle = useRef(() => {});
  toggle.current = () => {
    const tag = clip();
    if (tag?.paused) tag.play().catch(() => {});
    else tag?.pause();
  };
  useSpace(() => toggle.current());
  return (
    <>
      <Button
        variant="light"
        className="play-key"
        aria-label={at.playing ? "Stop" : "Play"}
        onClick={() => toggle.current()}
      >
        <Icon name={at.playing ? "pause" : "play"} />
      </Button>
      <span>{clock(at.now)}</span>
      <input
        type="range"
        aria-label="Where in the clip"
        aria-valuetext={`${clock(at.now)} of ${clock(at.length)}`}
        min={0}
        max={at.length || 1}
        step="any"
        value={at.now}
        style={{ "--at": `${at.length ? (at.now / at.length) * 100 : 0}%` } as CSSProperties}
        onChange={(event) => {
          const tag = clip();
          if (tag) tag.currentTime = Number(event.target.value);
        }}
      />
      <span>{clock(at.length)}</span>
    </>
  );
}

function Small({ item, file, source }: { item: StageItem; file: RoomFile; source: Source }) {
  const { client, film, revision } = source;
  const url = client.mediaUrl(film, file.path, item.version ?? revision);
  return <Sight file={file} url={url} />;
}

/** A picture or the first moment of a clip, with nothing to press; its name is beside it. */
export function Sight({
  file,
  url,
  onDone,
}: {
  file: RoomFile;
  url: string;
  onDone?: (shown: boolean) => void;
}) {
  const done = (shown: boolean) => () => onDone?.(shown);
  return shownAs(file) === "video" ? (
    <video
      src={url}
      crossOrigin="anonymous"
      muted
      preload="metadata"
      tabIndex={-1}
      aria-hidden="true"
      onLoadedData={done(true)}
      onError={(event) => {
        reload(event);
        onDone?.(false);
      }}
    />
  ) : (
    <Picture src={url} alt="" onLoad={done(true)} onFailed={done(false)} />
  );
}
