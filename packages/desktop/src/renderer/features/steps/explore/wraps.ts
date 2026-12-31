/** How many lines words take, measured before they are drawn: the table is laid out from it. */

/** So wide a letter is on average, in parts of its size: where nothing can be measured. */
const LETTER = 0.56;
let pen: OffscreenCanvasRenderingContext2D | null | undefined;

function widthOf(text: string, size: number, weight: number): number {
  if (typeof OffscreenCanvas === "undefined") return text.length * size * LETTER;
  pen ??= new OffscreenCanvas(1, 1).getContext("2d");
  if (!pen) return text.length * size * LETTER;
  pen.font = `${weight} ${size}px Geist, -apple-system, sans-serif`;
  return pen.measureText(text).width;
}

/** The lines of `text` in the width `w`, broken between words, and in one that is wider than `w`. */
export function linesIn(text: string, w: number, size: number, weight: number): number {
  const space = widthOf(" ", size, weight);
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const wide = widthOf(word, size, weight);
    if (used > 0 && used + space + wide > w) {
      lines++;
      used = 0;
    }
    const at = used > 0 ? used + space + wide : wide;
    const over = Math.max(0, Math.ceil(at / w) - 1);
    lines += over;
    used = at - over * w;
  }
  return lines;
}
