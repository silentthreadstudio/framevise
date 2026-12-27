/**
 * The small pictures the pointer and the eye go by: a strip of them in each scene, and the box that
 * shows the nearest one over the timeline. Drawn on canvases from the one sheet, when it arrives and
 * when the room changes size, and never while the film plays.
 */
import { memo, useEffect, useRef } from "react";
import { cells, filling, placeOf, type Sheet, tiles } from "./pictures.ts";

const decoded = new Map<Blob, { sheet: Promise<ImageBitmap>; users: number }>();

/** Draws from the decoded sheet: one decode for all who ask at once, freed after the last. */
async function fromSheet(data: Blob, draw: (sheet: ImageBitmap) => void) {
  const held = decoded.get(data) ?? { sheet: createImageBitmap(data), users: 0 };
  decoded.set(data, held);
  held.users++;
  try {
    draw(await held.sheet);
  } finally {
    if (--held.users === 0) {
      decoded.delete(data);
      (await held.sheet).close();
    }
  }
}

export const SceneStrip = memo(function SceneStrip({
  sheet,
  from,
  dur,
  once = false,
}: {
  sheet: Sheet | undefined;
  /** Seconds of the video. */
  from: number;
  dur: number;
  /** All of one film of one piece, with no gap between its pictures. */
  once?: boolean;
}) {
  const strip = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = strip.current;
    if (!canvas || !sheet) return;
    let gone = false;
    const paint = (bitmap: ImageBitmap) => {
      if (gone) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      const sharp = devicePixelRatio;
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(height * sharp);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.scale(sharp, sharp);
      const room = { width, height };
      const found = once ? cells(sheet, dur, room) : tiles(sheet, { from, dur }, room);
      for (const { index, x, w } of found) {
        const place = placeOf(sheet, index);
        if (!once) {
          context.drawImage(bitmap, ...place, x, 0, w, height);
          continue;
        }
        // On whole pixels of the screen, or a dark hair shows between two.
        const left = Math.round(x * sharp) / sharp;
        const wide = Math.round((x + w) * sharp) / sharp - left;
        context.drawImage(bitmap, ...filling(place, wide / height), left, 0, wide, height);
      }
      // The scene's name gives way to its pictures on a narrow screen, only once there are some.
      canvas.parentElement?.toggleAttribute("data-drawn", found.length > 0);
    };
    // A sheet that cannot be decoded leaves the scenes their names.
    const draw = () => void fromSheet(sheet.data, paint).catch(() => {});
    const size = new ResizeObserver(draw);
    size.observe(canvas);
    return () => {
      gone = true;
      size.disconnect();
      canvas.width = 0;
      canvas.parentElement?.removeAttribute("data-drawn");
    };
  }, [sheet, from, dur, once]);
  return <canvas ref={strip} className="scene-pictures" />;
});

/** The most a shown picture takes, px. */
const SHOWN = { w: 176, h: 150 };

/** The size a picture of this sheet is shown at under the pointer. */
export function shownSize({ w, h }: Pick<Sheet, "w" | "h">) {
  const scale = Math.min(SHOWN.w / w, SHOWN.h / h);
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
}

/**
 * Shows picture `index` on the canvas of the box, or hides it. Only that picture is kept: cutting it
 * from the compressed sheet decodes the sheet, for as long as that takes. `failed` is told when it
 * cannot be, and the next visit tries again.
 */
export function showPicture(
  canvas: HTMLCanvasElement,
  sheet: Sheet | undefined,
  index: number | undefined,
  failed: () => void,
) {
  canvas.hidden = index === undefined;
  if (!sheet || index === undefined) return;
  const now = `${sheet.url} ${index}`;
  if (canvas.dataset.picture === now) return;
  canvas.dataset.picture = now;
  const { w, h } = shownSize(sheet);
  const [wide, high] = [Math.round(w * devicePixelRatio), Math.round(h * devicePixelRatio)];
  // Sized once for a film: a new size is new memory.
  if (canvas.width !== wide || canvas.height !== high) {
    canvas.width = wide;
    canvas.height = high;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  createImageBitmap(sheet.data, ...placeOf(sheet, index)).then(
    (picture) => {
      // The pointer may have gone on to another while this one was decoded.
      if (canvas.dataset.picture === now) {
        canvas.getContext("2d")?.drawImage(picture, 0, 0, wide, high);
      }
      picture.close();
    },
    () => {
      if (canvas.dataset.picture !== now) return;
      delete canvas.dataset.picture;
      canvas.hidden = true;
      failed();
    },
  );
}
