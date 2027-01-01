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

/** So long the new pictures of a scene take to come over the old ones. */
export const COMES_MS = 500;

/** The pictures that are there give way to what is drawn next, from the left, behind a bright edge. */
function comesOver(canvas: HTMLCanvasElement) {
  const before = canvas.cloneNode() as HTMLCanvasElement;
  before.getContext("2d")?.drawImage(canvas, 0, 0);
  const edge = document.createElement("i");
  edge.className = "scene-edge";
  canvas.before(before);
  canvas.after(edge);
  const time = { duration: COMES_MS, easing: "ease-in-out" };
  const comes = canvas.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], time);
  edge.animate([{ left: "0%" }, { left: "100%" }], { ...time, fill: "forwards" });
  const done = () => {
    before.width = 0;
    before.remove();
    edge.remove();
  };
  comes.finished.then(done, done);
}

export const SceneStrip = memo(function SceneStrip({
  sheet,
  from,
  dur,
  once = false,
  stamp,
}: {
  sheet: Sheet | undefined;
  /** Seconds of the video. */
  from: number;
  dur: number;
  /** All of one film of one piece, with no gap between its pictures. */
  once?: boolean;
  /** The pictures of another one come over those that are there. */
  stamp?: string | undefined;
}) {
  const strip = useRef<HTMLCanvasElement>(null);
  const latest = useRef(stamp);
  latest.current = stamp;
  /** What is drawn there now. */
  const drawn = useRef<{ sheet: Sheet; stamp: string | undefined }>(undefined);
  useEffect(() => {
    const canvas = strip.current;
    if (!canvas) return;
    const empty = () => {
      canvas.width = 0;
      canvas.parentElement?.removeAttribute("data-drawn");
      drawn.current = undefined;
    };
    if (!sheet) return empty();
    let gone = false;
    const paint = (bitmap: ImageBitmap) => {
      if (gone) return;
      const was = drawn.current;
      if (was?.sheet !== sheet) {
        const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (was && was.stamp !== latest.current && canvas.width > 0 && !calm) comesOver(canvas);
        drawn.current = { sheet, stamp: latest.current };
      }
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
      // What is drawn stays until the next is: nothing flashes between two sheets.
      gone = true;
      size.disconnect();
    };
  }, [sheet, from, dur, once]);
  useEffect(() => {
    const canvas = strip.current;
    return () => {
      // Its memory goes with it.
      if (canvas) canvas.width = 0;
    };
  }, []);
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
