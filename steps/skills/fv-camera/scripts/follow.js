// A camera held by a person: late, a little past, back. All of it can be asked for any second, without the seconds before.
// follow(path, {speed, settle, late}): path(t) is a number (x, y, or the logarithm of a zoom). Returns camera(t).
// speed 7 = calm, 18 = quick. settle .7 = runs a little past, 1 = never. The whole delay is late + 2 * settle / speed: 0.35 s with
// the values below. path may jump from one wish to the next: follow() makes the way. It is also asked for seconds before 0.
export function follow(path, { speed = 7, settle = 0.7, late = 0.15 } = {}) {
  const z = Math.min(settle, 0.999),
    w = speed * Math.sqrt(1 - z * z),
    span = 8 / (z * speed),
    n = 240,
    weights = [];
  let sum = 0;
  // The answer of a spring to everything that happened in the last moments, added up.
  for (let i = 0; i < n; i++) {
    const s = ((i + 0.5) / n) * span,
      g = Math.exp(-z * speed * s) * Math.sin(w * s);
    weights.push([s, g]);
    sum += g;
  }
  return (t) => weights.reduce((a, [s, g]) => a + path(t - late - s) * g, 0) / sum;
}
// Zoom in ratios: from 1 to 4 passes 2 in the middle.
export const zoom = (from, to, k) => from * (to / from) ** k;
// The small unrest of a hand, in pixels. One seed for each axis.
export const sway = (t, seed = 1, size = 1) =>
  size * (3 * Math.sin(1.3 * t + seed) + 2 * Math.sin(3.1 * t + 3 * seed));
// Flat panels in one space. camera: {x, y, z, turn, lens}. Gives the place on the screen and the size there; draw the far ones first.
export const see = ([x, y, z], c, W = 1080, H = 1350) => {
  const a = Math.cos(c.turn),
    b = Math.sin(c.turn),
    across = x * a - z * b,
    away = x * b + z * a,
    size = c.lens / (away - c.z);
  return { x: W / 2 + (across - c.x) * size, y: H / 2 + (y - c.y) * size, size, away };
};
