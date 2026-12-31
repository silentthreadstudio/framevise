/**
 * The page belongs to the film: its words at the left, the picture it is about at the right, both on
 * the one dark ground of the app.
 */
import { type CSSProperties, type ReactNode, type UIEvent, useEffect, useState } from "react";
import { fileOf, loadPicture, reload, until } from "../../../shared/ui/loads.ts";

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
/** From here on a picture is clearly wider than it is high. */
const FLAT = 1.2;

function read(picture: Picture): Promise<Read> {
  const had = known.get(picture.src);
  if (had) return Promise.resolve({ ...picture, ratio: had });
  const of = (w: number, h: number): Read => {
    if (w && h) known.set(picture.src, w / h);
    return { ...picture, ratio: w / h || WIDE };
  };
  if (picture.video === undefined) {
    return loadPicture(picture.src).then((one) => of(one.naturalWidth, one.naturalHeight));
  }
  return new Promise((resolve, reject) => {
    const clip = document.createElement("video");
    [clip.crossOrigin, clip.preload] = ["anonymous", "metadata"];
    clip.onloadedmetadata = () => resolve(of(clip.videoWidth, clip.videoHeight));
    clip.onerror = reject;
    clip.src = picture.src;
  });
}

interface Shown {
  now?: Read;
  before?: Read;
  /** It did not load yet, and nothing of it was seen before. */
  waits?: boolean;
}

/**
 * The picture to show: the one before stays until the next is read, so that nothing flashes. One
 * that does not load gives way to what stands in its place, except to an earlier one of itself.
 */
function useRead(picture: Picture | undefined): Shown {
  const [shown, setShown] = useState<Shown>({});
  const { src, alt, video } = picture ?? {};
  useEffect(() => {
    if (src === undefined) return setShown({});
    return until(
      () => read({ src, alt: alt ?? "", video }),
      (now) =>
        setShown(({ now: was, before }) =>
          was && was.src !== now.src ? { now, before: was } : { now, ...(before && { before }) },
        ),
      () =>
        setShown((was) => (was.now && fileOf(was.now.src) === fileOf(src) ? was : { waits: true })),
    );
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
  /** The film's shape, until a picture says its own. */
  ratio?: number;
  /** What stands in the picture's place while there is none. */
  instead?: ReactNode;
  /** What is seen in the picture's place. */
  see?: ReactNode;
  /** The words have no column: what is seen has all of the page. */
  wide?: boolean;
  /** The film is done: it stands at the left, and its words are the files he takes along. */
  done?: boolean;
  children: ReactNode;
}) {
  const { picture, instead, see, wide, done, children } = props;
  const { now, before, waits } = useRead(see === undefined ? picture : undefined);
  const ratio = now?.ratio ?? props.ratio;
  return (
    <main
      className="page"
      data-wide={wide ? "" : undefined}
      data-done={done ? "" : undefined}
      data-flat={ratio && ratio > FLAT ? "" : undefined}
      // Its picture is on its way.
      data-reads={picture && see === undefined && !now && !waits ? "" : undefined}
    >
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
                onError={reload}
                preload="auto"
                tabIndex={-1}
                aria-hidden="true"
              />
            )),
        )}
        {(!picture || waits) && see === undefined && instead}
      </div>
    </main>
  );
}
