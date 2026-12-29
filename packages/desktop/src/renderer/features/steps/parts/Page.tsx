/**
 * The page belongs to the film: its words at the left, the picture it is about at the right, and one
 * ground under both, which is the colour of that picture. The line at the top of the window lies on
 * the same ground.
 */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { type Ground, groundOf, PLAIN_GROUND } from "./ground.ts";

export interface Picture {
  src: string;
  alt: string;
}

interface Read extends Picture {
  ground: Ground;
  ratio: number;
}

/** A picture is read once. */
const known = new Map<string, Read>();
/** Small enough to read at once, large enough that a thin line at the edge is still seen. */
const [W, H] = [96, 54];

function read(picture: Picture): Promise<Read> {
  const had = known.get(picture.src);
  if (had) return Promise.resolve({ ...had, alt: picture.alt });
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    const done = (ground: Ground, ratio: number) => {
      const made = { ...picture, ground, ratio };
      known.set(picture.src, made);
      resolve(made);
    };
    image.onload = () => {
      const ratio = image.naturalWidth / image.naturalHeight || W / H;
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [W, H];
      const on = canvas.getContext("2d", { willReadFrequently: true });
      try {
        if (!on) return done(PLAIN_GROUND, ratio);
        on.drawImage(image, 0, 0, W, H);
        done(groundOf(on.getImageData(0, 0, W, H).data, W, H), ratio);
      } catch {
        done({ ...PLAIN_GROUND, even: false }, ratio);
      }
    };
    image.onerror = () => resolve({ ...picture, ground: PLAIN_GROUND, ratio: W / H });
    image.src = picture.src;
  });
}

/** The picture to show: the one before stays until the next is read, so that nothing flashes. */
function useRead(picture: Picture | undefined): { now?: Read; before?: Read } {
  const [shown, setShown] = useState<{ now?: Read; before?: Read }>({});
  const { src, alt } = picture ?? {};
  useEffect(() => {
    if (src === undefined) return setShown({});
    let gone = false;
    read({ src, alt: alt ?? "" }).then((now) => {
      if (gone) return;
      setShown((was) =>
        was.now && was.now.src !== now.src ? { now, before: was.now } : { ...was, now },
      );
    });
    return () => {
      gone = true;
    };
  }, [src, alt]);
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

export function Page(props: {
  picture?: Picture | undefined;
  /** What stands in the picture's place while there is none. */
  instead?: ReactNode;
  children: ReactNode;
}) {
  const { picture, instead, children } = props;
  const { now, before } = useRead(picture);
  useGround(now?.ground ?? PLAIN_GROUND);
  return (
    <main className="page">
      <div className="page-words">{children}</div>
      <div className="page-see">
        {[before, now].map(
          (one, i) =>
            one && (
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
            ),
        )}
        {!picture && instead}
      </div>
    </main>
  );
}
