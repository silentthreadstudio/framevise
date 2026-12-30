/**
 * The pictures and clips that are in somebody's hands, each loaded before it is seen. A picture is
 * kept as it was drawn once: its file may be saved again at any moment, and is another one then.
 */
import type { RoomWorkPicture } from "@framevise/spec";
import { later, loadPicture, until } from "../../../shared/ui/loads.ts";
import { nameOf } from "./hands.ts";

/** Nothing is seen larger, in the pixels of a sharp screen. */
const LARGEST = 1_400;
/** So wide is the small raster by which two pictures are compared. */
export const RASTER = 32;
/** Where a clip stands while nobody works on it: late enough to show something. */
const REST_AT = 0.6;
/** Between the end of a clip and its next beginning. */
const BREATH_MS = 2_500;

export interface Shot {
  element: HTMLCanvasElement | HTMLVideoElement;
  there: boolean;
  /** The light of it, on the small raster; of a clip none. */
  light?: ArrayLike<number>;
  /** Of a clip: it plays again and again, or goes on to its end and stands. */
  play(on: boolean): void;
  /** Of a clip: it stands at once. */
  halt(): void;
  drop(): void;
}

const lightOf = (canvas: HTMLCanvasElement): ArrayLike<number> => {
  const small = document.createElement("canvas");
  small.width = RASTER;
  small.height = Math.max(8, Math.round((RASTER * canvas.height) / canvas.width));
  const pen = small.getContext("2d", { willReadFrequently: true });
  if (!pen) return [];
  pen.imageSmoothingQuality = "high";
  pen.drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = pen.getImageData(0, 0, small.width, small.height);
  return Array.from({ length: data.length / 4 }, (_, i) => {
    const at = i * 4;
    return (data[at] ?? 0) * 0.3 + (data[at + 1] ?? 0) * 0.6 + (data[at + 2] ?? 0) * 0.1;
  });
};

function still(picture: RoomWorkPicture, src: string, came: () => void, failed: () => void): Shot {
  const element = document.createElement("canvas");
  const less = Math.min(1, LARGEST / Math.max(picture.w, picture.h));
  element.width = Math.round(picture.w * less);
  element.height = Math.round(picture.h * less);
  const shot: Shot = { element, there: false, play() {}, halt() {}, drop: () => {} };
  shot.drop = until(
    () => loadPicture(src),
    (image) => {
      const pen = element.getContext("2d");
      if (pen) pen.imageSmoothingQuality = "high";
      pen?.drawImage(image, 0, 0, element.width, element.height);
      shot.light = lightOf(element);
      came();
    },
    failed,
  );
  return shot;
}

function clip(src: string, came: () => void, failed: () => void): Shot {
  const element = document.createElement("video");
  Object.assign(element, { crossOrigin: "anonymous", muted: true, preload: "auto", tabIndex: -1 });
  let on = false;
  let tries = 0;
  let off = () => {};
  let next: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    if (Number.isFinite(element.duration)) element.currentTime = element.duration * REST_AT;
  };
  const begin = () => {
    element.currentTime = 0;
    // It was taken off the page in the same moment.
    element.play().catch(() => {});
  };
  element.addEventListener("loadeddata", () => {
    if (!on) rest();
    came();
  });
  element.addEventListener("error", () => {
    failed();
    off = later(tries++, () => element.load());
  });
  element.addEventListener("ended", () => {
    if (on) next = setTimeout(begin, BREATH_MS);
    else rest();
  });
  element.src = src;
  const halt = () => {
    clearTimeout(next);
    next = undefined;
    element.pause();
  };
  return {
    ...{ element, there: false, halt },
    play(plays) {
      const was = on;
      on = plays;
      if (!plays) {
        clearTimeout(next);
        next = undefined;
        if (element.ended) rest();
      } else if (!was) begin();
      // Moved to another place of the page, it was stopped there by the browser.
      else if (element.paused && !element.ended) element.play().catch(() => {});
      else if (element.ended && next === undefined) begin();
    },
    drop() {
      off();
      halt();
      element.removeAttribute("src");
      element.load();
    },
  };
}

export class Album {
  readonly #shots = new Map<string, Shot>();
  readonly #asked = new Map<string, Promise<boolean>>();
  readonly #at: (picture: RoomWorkPicture) => string;
  readonly #late: () => void;

  /** `at` is where a picture is served; `late` hears of one that came after it had failed. */
  constructor(at: (picture: RoomWorkPicture) => string, late: () => void) {
    this.#at = at;
    this.#late = late;
  }

  get(picture: RoomWorkPicture): Shot | undefined {
    return this.#shots.get(nameOf(picture));
  }

  has(picture: RoomWorkPicture): boolean {
    return this.get(picture)?.there === true;
  }

  /** Answers once it is there, or has failed for the first time; it is asked for again then. */
  load(picture: RoomWorkPicture): Promise<boolean> {
    const name = nameOf(picture);
    const asked = this.#asked.get(name);
    if (asked) return this.has(picture) ? Promise.resolve(true) : asked;
    const answer = new Promise<boolean>((tell) => {
      let missed = false;
      const came = () => {
        if (shot.there) return;
        shot.there = true;
        tell(true);
        if (missed) this.#late();
      };
      const failed = () => {
        missed = true;
        tell(false);
      };
      const src = this.#at(picture);
      const shot =
        picture.kind === "video" ? clip(src, came, failed) : still(picture, src, came, failed);
      this.#shots.set(name, shot);
    });
    this.#asked.set(name, answer);
    return answer;
  }

  /** All others go. */
  keep(pictures: readonly RoomWorkPicture[]): void {
    const names = new Set(pictures.map(nameOf));
    for (const [name, shot] of [...this.#shots]) {
      if (names.has(name)) continue;
      shot.drop();
      this.#shots.delete(name);
      this.#asked.delete(name);
    }
  }
}
