/**
 * What there is to look at beside the words, whatever it is: sketches, inspiration, a gallery. One is
 * large and all of them are small, under it when they are wide and beside it when they are tall. It
 * always fits above the bar. One that is not made yet has its place already.
 */
import type { RoomFile } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { FileMedia, type Source } from "../../shared/review/Files.tsx";
import { shownAs } from "../../shared/review/model.ts";
import { Button, Icon } from "../../shared/ui/index.ts";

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
}) {
  const { items, source, cut, empty } = props;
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
    if (known > 1) setChosen((now + by + known) % known);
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
    for (const clip of stage.current?.querySelectorAll("video") ?? []) clip.pause();
    small.current?.children[now]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [now]);

  const sized = {
    "--ratio": ratio,
    "--n": Math.min(items.length, 3),
  } as CSSProperties;
  return (
    <section ref={stage} className="sight" aria-label="Pictures">
      <div
        className="sight-in"
        style={sized}
        data-tall={ratio < TALL ? "" : undefined}
        data-one={many ? undefined : ""}
        data-more={items.length > 3 ? "" : undefined}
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
                {item.file ? (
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
          {known > 1 && (
            <>
              <Button
                className="sight-key"
                aria-label="Picture before"
                onClick={() => go.current(-1)}
              >
                <Icon name="left" />
              </Button>
              <Button className="sight-key" aria-label="Next picture" onClick={() => go.current(1)}>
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
        {many && (
          <ul ref={small} className="sight-small">
            {items.map((item, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the places never change their order
              <li key={i}>
                {i < known && (
                  <button
                    type="button"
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
      onError={done(false)}
    />
  ) : (
    <img src={url} crossOrigin="anonymous" alt="" onLoad={done(true)} onError={done(false)} />
  );
}
