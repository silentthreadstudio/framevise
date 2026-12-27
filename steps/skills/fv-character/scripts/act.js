// Acting as orders, for any second. A key is [start, seconds, {what: value}, ease]; keys of one body in order of time.
// pose = act(rest, keys, t, 'soft')          the state at second t; numbers and lists of numbers
// pose = late(rest, keys, t, {head: .08, spine: [0, .03, .06]})    the same, but some parts read the orders a little later: weight
// elbow = arm([sx, sy], [hx, hy], upper, fore, side)   the hand has a place in the room, the elbow follows; side 1 or -1 bends it the other way.
//                                                    Keep the hand further away than a third of the arm, or the elbow becomes a spike
// blink(t, seed)  0 open, 1 closed, at uneven times.   breath(t)  -1 to 1, slow.
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a, b, u) =>
  Array.isArray(a) ? a.map((v, i) => mix(v, b[i], u)) : a + (b - a) * u;
export const EASE = {
  soft: (u) => u * u * (3 - 2 * u),
  drop: (u) => u * u,
  elastic: (u) => 1 + 3.2 * (u - 1) ** 3 + 2.2 * (u - 1) ** 2, // ink, rubber: past the mark and back
  heavy: (u) => u * u * u, // clay, stone: slow to start, lands hard
};
export function act(rest, keys, t, usual = "soft") {
  const v = { ...rest };
  for (const [start, len, set, ease] of keys) {
    if (t < start - 1e-6) continue;
    const u = clamp((t - start) / Math.max(len, 1e-3));
    for (const k in set) v[k] = mix(v[k], set[k], EASE[ease || usual](u));
  }
  return v;
}
export const late = (rest, keys, t, lag, usual) => {
  const v = act(rest, keys, t, usual);
  for (const k in lag)
    v[k] = Array.isArray(lag[k])
      ? lag[k].map((s, i) => act(rest, keys, t - s, usual)[k][i])
      : act(rest, keys, t - lag[k], usual)[k];
  return v;
};
export function arm([sx, sy], [hx, hy], a, b, side = 1) {
  const dx = hx - sx,
    dy = hy - sy,
    d = clamp(Math.hypot(dx, dy), Math.abs(a - b) + 0.01, a + b - 0.01),
    at = Math.atan2(dy, dx),
    bend = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)) * side;
  return [sx + Math.cos(at + bend) * a, sy + Math.sin(at + bend) * a];
}
const chance = (i, s) => {
  const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
export function blink(t, seed = 1) {
  let at = 0.6 + chance(0, seed);
  for (let i = 1; at < t + 0.3; i++) {
    const d = t - at;
    if (d > -0.06 && d < 0.14) return d < 0 ? 1 + d / 0.06 : 1 - d / 0.14;
    at += 1.6 + 3.2 * chance(i, seed) ** 2;
    if (chance(i, seed + 5) > 0.82) at -= 1.35;
  }
  return 0;
}
export const breath = (t, seconds = 3.4) => Math.sin((2 * Math.PI * t) / seconds);
