/** The pictures and clips of the first page. Each comes when it is near, and each may be missing. */
import { cover, type Pen, type Picture, sheetOf } from "./draw.ts";

/** The addresses the page was built with. */
export interface Addresses {
  wall: Record<string, { clip?: string; still?: string }>;
  sun: { clip?: string; picture?: string; still?: string };
  scenes: (string | undefined)[];
  words?: string;
  takes?: string;
}

const get = (src?: string): Promise<ImageBitmap | undefined> =>
  src
    ? fetch(src)
        .then((answer) => (answer.ok ? answer.blob() : Promise.reject(answer.status)))
        .then((blob) => createImageBitmap(blob))
        .catch(() => undefined)
    : Promise.resolve(undefined);

/** A silent clip that runs only while somebody draws it; its still stands in until it runs. */
export class Clip {
  still?: ImageBitmap | undefined;
  #video?: HTMLVideoElement;
  #runs = false;
  #wanted = false;

  constructor(
    readonly address: string | undefined,
    readonly picture: string | undefined,
  ) {}

  async loadStill() {
    this.still = await get(this.picture);
  }

  play() {
    if (this.#wanted) return;
    this.#wanted = true;
    if (!this.address) return;
    if (!this.#video) {
      const video = document.createElement("video");
      Object.assign(video, { muted: true, loop: true, playsInline: true, preload: "auto" });
      video.addEventListener("playing", () => {
        this.#runs = true;
      });
      video.src = this.address;
      this.#video = video;
    }
    // A phone that saves its battery refuses: then the still stays.
    this.#video.play().catch(() => {});
  }

  rest() {
    if (!this.#wanted) return;
    this.#wanted = false;
    this.#video?.pause();
  }

  get now(): Picture | undefined {
    return this.#runs && (this.#video?.readyState ?? 0) >= 2 ? this.#video : this.still;
  }

  get moves() {
    return this.#runs && this.#wanted;
  }
}

/** Three pictures of the film for each second, twenty-five to a sheet. */
const EACH = 3;
const PER_SHEET = 25;
export const LENGTH = 58.3;
const LAST = Math.floor(LENGTH * EACH) - 1;

export class Media {
  readonly wall: Record<string, Clip>;
  readonly sun: Clip;
  still?: ImageBitmap | undefined;
  words?: ImageBitmap | undefined;
  takes?: ImageBitmap | undefined;
  readonly #sheets: (ImageBitmap | undefined)[] = [];
  readonly #cell = sheetOf(1, 1);
  #cellOf = -1;
  readonly #at: Addresses;

  constructor(at: Addresses) {
    this.#at = at;
    this.wall = Object.fromEntries(
      Object.entries(at.wall).map(([id, { clip, still }]) => [id, new Clip(clip, still)]),
    );
    this.sun = new Clip(at.sun.clip, at.sun.picture);
  }

  /** What the first screen shows. */
  first() {
    return Promise.all([this.sun, ...Object.values(this.wall)].map((clip) => clip.loadStill()));
  }

  /** What comes behind the wall; `done` when the paper world has all of its pictures. */
  async rest(done: () => void) {
    [this.still, this.words] = await Promise.all([get(this.#at.sun.still), get(this.#at.words)]);
    done();
    for (const [i, address] of this.#at.scenes.entries()) this.#sheets[i] = await get(address);
    this.takes = await get(this.#at.takes);
  }

  /** The film at a second, filling a place; false while its sheet is on its way. */
  scene(g: Pen, second: number, x: number, y: number, w: number, h: number): boolean {
    const i = Math.min(LAST, Math.max(0, Math.floor(second * EACH)));
    const sheet = this.#sheets[Math.floor(i / PER_SHEET)];
    if (!sheet) return false;
    const cw = sheet.width / 5;
    const ch = sheet.height / 5;
    const n = i % PER_SHEET;
    cover(g, sheet, x, y, w, h, [(n % 5) * cw, Math.floor(n / 5) * ch, cw, ch]);
    return true;
  }

  /** The same as a picture of its own, for the paper world; it is drawn again only when it changes. */
  sceneAlone(second: number): { picture: HTMLCanvasElement; key: number } | undefined {
    const key = Math.min(LAST, Math.max(0, Math.floor(second * EACH)));
    const [canvas, g] = this.#cell;
    if (key === this.#cellOf) return { picture: canvas, key };
    const sheet = this.#sheets[Math.floor(key / PER_SHEET)];
    if (!sheet) return undefined;
    if (canvas.width !== sheet.width / 5) {
      canvas.width = sheet.width / 5;
      canvas.height = sheet.height / 5;
    }
    this.scene(g, second, 0, 0, canvas.width, canvas.height);
    this.#cellOf = key;
    return { picture: canvas, key };
  }
}
