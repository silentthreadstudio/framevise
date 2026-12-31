/**
 * The mark of a picture: a few numbers for each square of it, taken from the very bytes the video
 * chip gets, so that a picture drawn another day can be held against it. The bytes of a square are
 * added up, each by a weight that grows to the right and down: something small that moves within its
 * square changes the mark as well.
 */

/** The side of a square, pixels; the colours, one for each four pixels, have half of it. */
const SQUARE = 32;
/** The weights are 1 to 23, so the sum of a square without its last 7 bits fits in 16. */
const FINE = 7;
/**
 * Two marks of one picture may be this far apart: the chip rounds a turned or scaled picture
 * otherwise after other pictures. Seen on a drawn film of 60 s: 28 at most, and nothing at all in
 * 29 of 30 pictures. A white dot of 5 pixels a side is more, as is one of 10 that moves by 8.
 */
const APART = 48;

/** How many bytes the mark of a picture has. */
export const markBytes = (w: number, h: number) =>
  Math.ceil(w / SQUARE) * Math.ceil(h / SQUARE) * 3 * 2;

/** In the stage: `marker(w, h)` gives the function that marks the NV12 bytes of a picture. */
export const MARKER = `
const marker = (w, h) => {
  const row = w / 4;
  const across = Math.ceil(w / ${SQUARE});
  const squares = across * Math.ceil(h / ${SQUARE});
  return (bytes) => {
    const four = new Uint32Array(bytes.buffer);
    const sums = new Uint32Array(squares * 3);
    let i = 0;
    for (let y = 0; y < h; y++) {
      const first = (y >> 5) * across;
      const down = 1 + ((y & 31) >> 1);
      for (let x = 0; x < row; x++) {
        const v = four[i++];
        const two = (v & 0xff00ff) + ((v >>> 8) & 0xff00ff);
        sums[first + (x >> 3)] += ((two & 0xffff) + (two >>> 16)) * (down + (x & 7));
      }
    }
    for (let y = 0; y < h / 2; y++) {
      const first = squares + (y >> 4) * across;
      const down = 1 + (y & 15);
      for (let x = 0; x < row; x++) {
        const v = four[i++];
        const by = down + (x & 7);
        const at = first + (x >> 3);
        sums[at] += ((v & 0xff) + ((v >>> 16) & 0xff)) * by;
        sums[at + squares] += (((v >>> 8) & 0xff) + (v >>> 24)) * by;
      }
    }
    return Uint16Array.from(sums, (sum) => sum >>> ${FINE});
  };
};`;

const numbers = (mark: Buffer) =>
  new Uint16Array(mark.buffer.slice(mark.byteOffset, mark.byteOffset + mark.length));

/** Whether two marks are of one picture, but for what the chip may round otherwise. */
export function alike(a: Buffer, b: Buffer): boolean {
  if (a.equals(b)) return true;
  if (a.length !== b.length) return false;
  const other = numbers(b);
  return numbers(a).every((value, i) => Math.abs(value - (other[i] ?? 0)) <= APART);
}

/** How much changes from one picture to another: only good to compare with other changes. */
export function change(a: Buffer, b: Buffer): number {
  const other = numbers(b);
  return numbers(a).reduce((sum, value, i) => sum + Math.abs(value - (other[i] ?? 0)), 0);
}
