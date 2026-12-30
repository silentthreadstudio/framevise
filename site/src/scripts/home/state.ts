/** Where everything of the first page's film stands. GSAP changes the numbers, the drawing reads them. */
export const REST = {
  // The frame: its middle and its height, in parts of the screen.
  fx: 0.73,
  fy: 0.5,
  fh: 0.84,
  // The camera in the paper world.
  yaw: 0,
  pitch: 0,
  cz: 0,
  cy: 0,
  open: 0,
  spread: 0,
  // The film's own picture over the paper, running or on the time line.
  video: 1,
  live: 1,
  // The time line, and how far the film has played on it.
  bench: 0,
  play: 0,
  // Each board comes in from the left and goes out to the right.
  plan: 0,
  planOut: 0,
  idea: 0,
  ideaOut: 0,
  make: 0,
  makeOut: 0,
  yes: 0,
  yesOut: 0,
  run: 0,
  runOut: 0,
  typed: 0,
  fan: 0,
  pick: 0,
  cards: 0,
  strike: 0,
  fall: 0,
  chips: 0,
  box: 0,
  said: 0,
  finale: 0,
  // The circle: its corners, its place in the film's own size, its radius.
  sides: 96,
  wx: 540,
  wy: 465,
  cr: 169,
  squash: 1,
  /** 0: in the picture. 1: the full stop of headline `dot`. */
  out: 0,
  dot: 0,
  birds: 1,
};
export type State = typeof REST;
export const S: State = { ...REST };

export interface Frame {
  fx: number;
  fy: number;
  fh: number;
}
export const screen = { w: 1, h: 1, upright: false };

/** The places a frame takes on this screen. */
export let places = placesFor();
export function measure(w: number, h: number) {
  Object.assign(screen, { w, h, upright: h > w });
  places = placesFor();
}

function placesFor() {
  const { w, h, upright } = screen;
  const cover = Math.max(1, (w * 1.25) / h);
  const open: Frame = { fx: 0.5, fy: cover > 1.25 ? 0.33 * cover : 0.5, fh: cover };
  const full: Frame = { fx: 0.5, fy: 0.5, fh: upright ? 0.8 : 1.08 };
  if (upright) {
    const tall = h > w * 1.6;
    const fh = tall ? Math.min(0.55, (w * 0.96 * 1.25) / h) : 0.53;
    const fy = (tall ? 88 : 34) / h + fh / 2;
    const at: Frame = { fx: 0.5, fy, fh };
    return {
      ...{ open, full, left: at, right: at },
      apart: { fx: 0.5, fy, fh: fh * (tall ? 0.66 : 0.74) },
      notes: { fx: 0.5, fy: (tall ? 54 : 34) / h + fh * 0.41, fh: fh * 0.82 },
      wide: { fx: 0.5, fy: tall ? 0.235 : 0.215, fh: tall ? 0.29 : 0.3 },
      done: { fx: 0.5, fy: 0.5, fh: 0.72, cy: -190 },
      fly: 0.62,
      bench: tall ? [0.405, 0.745] : [0.385, 0.7],
    };
  }
  const fh = Math.min(0.86, (w * 0.44) / (h * 0.8));
  const right: Frame = { fx: 0.73, fy: 0.5, fh };
  return {
    ...{ open, full, right, notes: right },
    left: { fx: 0.27, fy: 0.5, fh },
    apart: { fx: 0.28, fy: 0.5, fh: fh * 0.66 },
    wide: { fx: 0.5, fy: 0.215, fh: 0.37 },
    done: { fx: 0.5, fy: 0.5, fh: 1.08, cy: -215 },
    fly: 0.9,
    bench: [0.435, 0.815],
  };
}

/** The frame on this screen, and how large one unit of the film is in it. */
export function frame() {
  const k = (S.fh * screen.h) / 1350;
  return {
    k,
    x: S.fx * screen.w - 540 * k,
    y: S.fy * screen.h - 675 * k,
    w: 1080 * k,
    h: 1350 * k,
  };
}
