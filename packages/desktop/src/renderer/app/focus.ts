/**
 * Where a strip picture is cut: at the part of it where most is going on. A tall picture in a low
 * frame would else show the empty sky over what matters.
 */

/** As small as it can be read and still tell one row from another. */
const ACROSS = 48;

/**
 * `object-position` in percent for a picture of `w` by `h` greys in a frame of `ratio` (width to
 * height), or nothing where the picture is of one colour and shows nothing.
 */
export function focusAt(
  greys: ArrayLike<number>,
  w: number,
  h: number,
  ratio: number,
): { x: number; y: number } | undefined {
  let low = 255;
  let high = 0;
  const rows = new Array<number>(h).fill(0);
  const columns = new Array<number>(w).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = greys[y * w + x] ?? 0;
      low = Math.min(low, at);
      high = Math.max(high, at);
      // How much changes from here to the right and downward.
      const right = x + 1 < w ? Math.abs(at - (greys[y * w + x + 1] ?? 0)) : 0;
      const down = y + 1 < h ? Math.abs(at - (greys[(y + 1) * w + x] ?? 0)) : 0;
      rows[y] = (rows[y] ?? 0) + right + down;
      columns[x] = (columns[x] ?? 0) + right + down;
    }
  }
  if (high - low < 12) return undefined;
  const tall = w / h < ratio;
  const lines = tall ? rows : columns;
  const seen = Math.min(lines.length, Math.max(1, Math.round(tall ? w / ratio : h * ratio)));
  const room = lines.length - seen;
  /** The first of the best runs, and the last: the cut lies between them, the thing in its middle. */
  let best = -1;
  let first = 0;
  let last = 0;
  for (let start = 0; start <= room; start++) {
    let sum = 0;
    for (let i = start; i < start + seen; i++) sum += lines[i] ?? 0;
    if (sum > best + 1e-6) {
      best = sum;
      first = start;
      last = start;
    } else if (sum > best - 1e-6 && start === last + 1) last = start;
  }
  const percent = room > 0 ? ((first + last) / 2 / room) * 100 : 50;
  return tall ? { x: 50, y: percent } : { x: percent, y: 50 };
}

/** So much of a picture in one screen colour, and it is raw material: a sheet to be cut out. */
const SCREENED = 0.2;

/**
 * Whether much of a picture is the one flat pink, green or blue that things are cut out from. `rgba`
 * has four numbers for each point.
 */
export function onScreen(rgba: ArrayLike<number>): boolean {
  const same = new Map<number, number>();
  const all = rgba.length / 4;
  for (let i = 0; i < all; i++) {
    const [r, g, b] = [rgba[i * 4] ?? 0, rgba[i * 4 + 1] ?? 0, rgba[i * 4 + 2] ?? 0];
    const pink = Math.min(r, b) > 200 && g < 70;
    const green = g > 170 && Math.max(r, b) < 90;
    const blue = b > 200 && Math.max(r, g) < 70;
    if (!pink && !green && !blue) continue;
    const colour = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    same.set(colour, (same.get(colour) ?? 0) + 1);
  }
  return Math.max(0, ...same.values()) > all * SCREENED;
}

/**
 * The same for a picture or a frame on the page; nothing too where it lies on a screen colour. One
 * that cannot be read stays as it is.
 */
export function focusOf(
  source: HTMLImageElement | HTMLVideoElement,
  ratio: number,
): { x: number; y: number } | undefined {
  const [width, height] =
    source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight];
  if (!width || !height) return { x: 50, y: 50 };
  const w = ACROSS;
  const h = Math.max(1, Math.min(ACROSS * 3, Math.round((ACROSS * height) / width)));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return { x: 50, y: 50 };
  try {
    context.drawImage(source, 0, 0, w, h);
    const { data } = context.getImageData(0, 0, w, h);
    if (onScreen(data)) return undefined;
    const greys = new Uint8Array(w * h);
    for (let i = 0; i < greys.length; i++) {
      greys[i] =
        0.3 * (data[i * 4] ?? 0) + 0.59 * (data[i * 4 + 1] ?? 0) + 0.11 * (data[i * 4 + 2] ?? 0);
    }
    return focusAt(greys, w, h, ratio);
  } catch {
    return { x: 50, y: 50 };
  }
}
