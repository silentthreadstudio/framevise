/**
 * The page belongs to the film: its words at the left, the picture it is about at the right, and one
 * ground under both, which is the colour of that picture. The line at the top of the window lies on
 * the same ground.
 */
import {
  type CSSProperties,
  type ReactNode,
  type UIEvent,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { type Ground, groundOf, PLAIN_GROUND, paperGround } from "./ground.ts";

export interface Picture {
  src: string;
  alt: string;
  /** It is a clip: the second whose picture gives the ground. */
  video?: number | undefined;
  /** It is seen as a card (`see`): how much deeper than its edge the ground is. */
  card?: number | undefined;
  /** It only tints the paper that others lie on: the share of paper in the ground. */
  wash?: number | undefined;
}

interface Read extends Picture {
  ground: Ground;
  /** The paper it is drawn on. */
  flat: Ground;
  ratio: number;
}

/** A picture is read once. */
const known = new Map<string, Read>();
/** Small enough to read at once, large enough that a thin line at the edge is still seen. */
const [W, H] = [96, 54];

function read(picture: Picture): Promise<Read> {
  const key = `${picture.src} ${picture.video ?? ""} ${picture.card ?? ""} ${picture.wash ?? ""}`;
  const had = known.get(key);
  if (had) return Promise.resolve({ ...had, alt: picture.alt });
  return new Promise((resolve) => {
    const done = (ground: Ground, ratio: number, flat = ground) => {
      const made = { ...picture, ground, ratio, flat };
      known.set(key, made);
      resolve(made);
    };
    const none = () =>
      resolve({ ...picture, ground: PLAIN_GROUND, flat: PLAIN_GROUND, ratio: W / H });
    const paint = (of: CanvasImageSource, ratio: number) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [W, H];
      const on = canvas.getContext("2d", { willReadFrequently: true });
      try {
        if (!on) return done(PLAIN_GROUND, ratio);
        on.drawImage(of, 0, 0, W, H);
        const { data } = on.getImageData(0, 0, W, H);
        done(groundOf(data, W, H, picture.card, picture.wash), ratio, paperGround(data));
      } catch {
        done({ ...PLAIN_GROUND, even: false }, ratio);
      }
    };
    if (picture.video !== undefined) {
      const clip = document.createElement("video");
      [clip.crossOrigin, clip.muted, clip.preload] = ["anonymous", true, "auto"];
      clip.onloadeddata = () => {
        clip.onseeked = () => paint(clip, clip.videoWidth / clip.videoHeight || W / H);
        clip.currentTime = Math.min(picture.video ?? 0, Math.max(0, clip.duration - 0.1));
      };
      clip.onerror = none;
      clip.src = picture.src;
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => paint(image, image.naturalWidth / image.naturalHeight || W / H);
    image.onerror = none;
    image.src = picture.src;
  });
}

/** The picture to show: the one before stays until the next is read, so that nothing flashes. */
function useRead(picture: Picture | undefined): { now?: Read; before?: Read } {
  const [shown, setShown] = useState<{ now?: Read; before?: Read }>({});
  const { src, alt, video, card, wash } = picture ?? {};
  useEffect(() => {
    if (src === undefined) return setShown({});
    let gone = false;
    read({ src, alt: alt ?? "", video, card, wash }).then((now) => {
      if (gone) return;
      setShown((was) =>
        was.now && was.now.src !== now.src ? { now, before: was.now } : { ...was, now },
      );
    });
    return () => {
      gone = true;
    };
  }, [src, alt, video, card, wash]);
  return shown;
}

/** Tells the whole window its ground, for the line at the top and the edges. */
function useGround(ground: Ground) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const names = { ground: ground.ground, ink: ground.ink, mid: ground.mid, soft: ground.soft };
    for (const [name, value] of Object.entries(names)) {
      root.style.setProperty(name === "ground" ? "--ground" : `--ground-${name}`, value);
    }
    root.dataset.ground = ground.tone;
  }, [ground]);
  useLayoutEffect(
    () => () => {
      const root = document.documentElement;
      for (const name of ["", "-ink", "-mid", "-soft"])
        root.style.removeProperty(`--ground${name}`);
      delete root.dataset.ground;
    },
    [],
  );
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
  /** What is seen in the picture's place; the picture then only gives the ground. */
  see?: ReactNode;
  /**
   * A wide picture whose edge is of many colours takes the whole right side, under the line at the
   * top, and is cut at its sides. One with an even edge already runs into the ground whole.
   */
  fill?: boolean;
  /** The words have no column: what is seen has all of the page. */
  wide?: boolean;
  /** A ground of its own, where no picture gives one. */
  ground?: Ground | undefined;
  children: ReactNode;
}) {
  const { picture, instead, see, wide, children } = props;
  const { now, before } = useRead(picture);
  const filled = props.fill && see === undefined && now && !now.ground.even && now.ratio > 1.3;
  // Beside a picture that fills its side lies the colour of its paper.
  useGround(props.ground ?? (filled ? now.flat : now?.ground) ?? PLAIN_GROUND);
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
                data-even={one.ground.even ? "" : undefined}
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
                data-even={one.ground.even ? "" : undefined}
                data-before={i === 0 ? "" : undefined}
                style={{ "--ratio": one.ratio } as CSSProperties}
                src={`${one.src}#t=${one.video}`}
                crossOrigin="anonymous"
                muted
                preload="auto"
                aria-hidden="true"
              />
            )),
        )}
        {!picture && see === undefined && instead}
      </div>
    </main>
  );
}
