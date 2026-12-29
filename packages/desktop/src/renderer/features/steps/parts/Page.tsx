/**
 * The page belongs to the film: its words at the left, the picture it is about at the right, both on
 * the one dark ground of the app.
 */
import { type CSSProperties, type ReactNode, type UIEvent, useEffect, useState } from "react";

export interface Picture {
  src: string;
  alt: string;
  /** It is a clip: the second whose frame stands. */
  video?: number | undefined;
}

interface Read extends Picture {
  ratio: number;
}

/** A picture's shape is read once. */
const known = new Map<string, number>();
const WIDE = 16 / 9;

function read(picture: Picture): Promise<Read> {
  const had = known.get(picture.src);
  if (had) return Promise.resolve({ ...picture, ratio: had });
  return new Promise((resolve) => {
    const done = (w: number, h: number) => {
      const ratio = w / h || WIDE;
      if (w && h) known.set(picture.src, ratio);
      resolve({ ...picture, ratio });
    };
    const none = () => resolve({ ...picture, ratio: WIDE });
    if (picture.video !== undefined) {
      const clip = document.createElement("video");
      [clip.crossOrigin, clip.preload] = ["anonymous", "metadata"];
      clip.onloadedmetadata = () => done(clip.videoWidth, clip.videoHeight);
      clip.onerror = none;
      clip.src = picture.src;
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => done(image.naturalWidth, image.naturalHeight);
    image.onerror = none;
    image.src = picture.src;
  });
}

/** The picture to show: the one before stays until the next is read, so that nothing flashes. */
function useRead(picture: Picture | undefined): { now?: Read; before?: Read } {
  const [shown, setShown] = useState<{ now?: Read; before?: Read }>({});
  const { src, alt, video } = picture ?? {};
  useEffect(() => {
    if (src === undefined) return setShown({});
    let gone = false;
    read({ src, alt: alt ?? "", video }).then((now) => {
      if (gone) return;
      setShown((was) =>
        was.now && was.now.src !== now.src ? { now, before: was.now } : { ...was, now },
      );
    });
    return () => {
      gone = true;
    };
  }, [src, alt, video]);
  return shown;
}

/** So long after the last movement the bar that shows where one is goes away again. */
const SCROLLED_MS = 800;
const still = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** A scrollbar is there only while he moves the words. */
function onScroll({ currentTarget: at }: UIEvent<HTMLElement>) {
  at.dataset.scrolling = "";
  clearTimeout(still.get(at));
  still.set(
    at,
    setTimeout(() => delete at.dataset.scrolling, SCROLLED_MS),
  );
}

export function Page(props: {
  picture?: Picture | undefined;
  /** What stands in the picture's place while there is none. */
  instead?: ReactNode;
  /** What is seen in the picture's place. */
  see?: ReactNode;
  /** A wide picture takes the whole right side, under the line at the top, and is cut at its sides. */
  fill?: boolean;
  /** The words have no column: what is seen has all of the page. */
  wide?: boolean;
  children: ReactNode;
}) {
  const { picture, instead, see, wide, children } = props;
  const { now, before } = useRead(see === undefined ? picture : undefined);
  const filled = props.fill && now && now.ratio > 1.3;
  return (
    <main className="page" data-wide={wide ? "" : undefined} data-fill={filled ? "" : undefined}>
      <div className="page-words" onScroll={onScroll}>
        {children}
      </div>
      <div className="page-see">
        {see}
        {(see === undefined ? [before, now] : []).map(
          (one, i) =>
            one &&
            (one.video === undefined ? (
              <img
                key={one.src}
                className="page-picture"
                data-before={i === 0 ? "" : undefined}
                style={{ "--ratio": one.ratio } as CSSProperties}
                src={one.src}
                crossOrigin="anonymous"
                alt={i === 0 ? "" : one.alt}
                aria-hidden={i === 0 || undefined}
                draggable={false}
              />
            ) : (
              // One frame of a clip, standing still.
              <video
                key={one.src}
                className="page-picture"
                data-before={i === 0 ? "" : undefined}
                style={{ "--ratio": one.ratio } as CSSProperties}
                src={`${one.src}#t=${one.video}`}
                crossOrigin="anonymous"
                muted
                preload="auto"
                tabIndex={-1}
                aria-hidden="true"
              />
            )),
        )}
        {!picture && see === undefined && instead}
      </div>
    </main>
  );
}
