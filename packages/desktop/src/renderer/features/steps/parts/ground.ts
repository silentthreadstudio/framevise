/**
 * The ground of a page, taken from the picture that lies on it: the colour of its edge, so that
 * words and picture share one sheet. An uneven edge gets a calm ground of its own instead. The words
 * on either are dark or light by their contrast, never under 4.5 to 1.
 */
export type Rgb = readonly [number, number, number];

export interface Ground {
  /** The edge is one colour: the picture may run into the ground with no line between them. */
  even: boolean;
  tone: "light" | "dark";
  ground: string;
  ink: string;
  /** Words that are read second, and third. */
  mid: string;
  soft: string;
}

/** How far a pixel of the edge may lie from its colour, and how many of them must be that near. */
const NEAR = 18;
const EVEN = 0.88;
/** The least that words stand out from their ground. */
export const LEAST = 4.5;

const INK: Rgb = [27, 26, 24];
const PALE: Rgb = [244, 241, 234];
const BLACK: Rgb = [0, 0, 0];
/** The paper that many pictures lie on together. */
const PAPER: Rgb = [236, 231, 221];
const WHITE: Rgb = [255, 255, 255];
/** The warm greys that an uneven picture lies on, light and dark. */
const CALM_LIGHT: Rgb = [233, 231, 227];
const CALM_DARK: Rgb = [30, 29, 27];
/** The ground before there is a picture. */
export const PLAIN: Rgb = [233, 231, 227];

export function luminance([r, g, b]: Rgb): number {
  const [x, y, z] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const mix = (a: Rgb, b: Rgb, share: number): Rgb =>
  a.map((v, i) => Math.round(v + ((b[i] as number) - v) * share)) as unknown as Rgb;

export const hex = (of: Rgb) => `#${of.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The words for a ground: the app's own ink where it can be read, else pure black or white. */
export function wordsFor(ground: Rgb): Omit<Ground, "even" | "ground"> {
  const own = contrast(INK, ground) >= contrast(PALE, ground) ? INK : PALE;
  const hard = contrast(BLACK, ground) >= contrast(WHITE, ground) ? BLACK : WHITE;
  const ink = contrast(own, ground) >= LEAST ? own : hard;
  // As quiet as asked, and less where that could not be read.
  const quiet = (share: number): Rgb => {
    for (let s = share; s > 0; s -= 0.02) {
      const made = mix(ink, ground, s);
      if (contrast(made, ground) >= LEAST + 0.1) return made;
    }
    return ink;
  };
  return {
    tone: luminance(ink) < luminance(ground) ? "light" : "dark",
    ink: hex(ink),
    mid: hex(quiet(0.14)),
    soft: hex(quiet(0.3)),
  };
}

const median = (all: number[]) => all.toSorted((a, b) => a - b)[all.length >> 1] ?? 0;

/** The ground for a picture, from its pixels as a canvas gives them. */
export function groundOf(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  /**
   * The picture lies on the ground as a card, with a shadow: the ground is its edge's colour, even or
   * not, darkened by this share where it is light, so that the card stands off it.
   */
  card?: number,
  /** Many pictures lie on it: the edge's colour only tints the paper, this much of it being paper. */
  wash?: number,
): Ground {
  const edge: Rgb[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x > 1 && x < w - 2 && y > 1 && y < h - 2) continue;
      const i = (y * w + x) * 4;
      edge.push([data[i] as number, data[i + 1] as number, data[i + 2] as number]);
    }
  }
  const middle = [0, 1, 2].map((c) => median(edge.map((p) => p[c] as number))) as unknown as Rgb;
  const near = edge.filter((p) => p.every((v, c) => Math.abs(v - (middle[c] as number)) <= NEAR));
  if (wash !== undefined) {
    const paper = mix(middle, PAPER, wash);
    return { even: true, ground: hex(paper), ...wordsFor(paper) };
  }
  if (card !== undefined) {
    const deep = luminance(middle) > 0.3 ? mix(middle, BLACK, card) : middle;
    return { even: true, ground: hex(deep), ...wordsFor(deep) };
  }
  const even = near.length >= edge.length * EVEN;
  const ground = even
    ? middle
    : mix(middle, luminance(middle) > 0.2 ? CALM_LIGHT : CALM_DARK, 0.84);
  return { even, ground: hex(ground), ...wordsFor(ground) };
}

/**
 * The ground beside a picture that fills its side: the paper it is drawn on, which is the light
 * colour it has most of where a fifth of it or more is that, and else the colour it has most of. Its
 * edge may be of many colours there, and their middle one is a grey that the picture does not have.
 */
export function paperGround(data: Uint8ClampedArray): Ground {
  const found = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i] as number, data[i + 1] as number, data[i + 2] as number];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const sum = found.get(key) ?? [0, 0, 0, 0];
    found.set(key, [sum[0] + r, sum[1] + g, sum[2] + b, sum[3] + 1]);
  }
  const all = [...found.values()]
    .toSorted((a, b) => b[3] - a[3])
    .map(([r, g, b, n]) => ({
      n,
      of: [r, g, b].map((v) => Math.round(v / n)) as unknown as Rgb,
    }));
  const light = all.find((one) => luminance(one.of) > 0.6 && one.n >= data.length / 4 / 5);
  const of = (light ?? all[0])?.of ?? PLAIN;
  return { even: true, ground: hex(of), ...wordsFor(of) };
}

/** The grounds of the screens with no film on them: warm paper, and a blue-grey for the tools. */
export const FIRST_GROUND: Ground = {
  even: true,
  ground: hex([239, 231, 213]),
  ...wordsFor([239, 231, 213]),
};
export const TOOLS_GROUND: Ground = {
  even: true,
  ground: hex([223, 230, 238]),
  ...wordsFor([223, 230, 238]),
};

export const PLAIN_GROUND: Ground = { even: true, ground: hex(PLAIN), ...wordsFor(PLAIN) };
