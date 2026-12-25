/**
 * How things move, from the numbers that the picture itself is drawn with: more exact than pixels.
 * `at(t)` returns { name: { x, y, size } } in picture pixels, such as what your move.js works out.
 *
 *   import { probe, pull } from "./probe.mjs";
 *   console.table(probe(at, 3, 6));             // starts, rests, jumps, sizeJumps, steady
 *   console.log(pull(at, "ball", 4, 4.6));      // one steady number is gravity; near zero floats
 *
 * `starts` alike for many things: a machine. `steady` long on a living thing: a slide. `jumps`: look
 * at that strip. No `rests`: nothing matters. It does not see a size that drifts slowly. A clean
 * result is not yet a good film.
 */
export function probe(at, from, to, fps = 60) {
  const n = Math.round((to - from) * fps),
    time = (i) => +(from + i / fps).toFixed(3);
  const all = Array.from({ length: n + 1 }, (_, i) => at(from + i / fps));
  return Object.keys(all[0]).map((name) => {
    const p = all.map((frame) => frame[name]);
    const step = p.slice(1).map((b, i) => Math.hypot(b.x - p[i].x, b.y - p[i].y));
    const out = { name, starts: [], rests: [], jumps: [], sizeJumps: [], steady: 0 };
    const grow = p.slice(1).map((b, i) => Math.abs(b.size / p[i].size - 1));
    const alone = (list, i, least) =>
      list[i] > least + 3 * Math.max(list[i - 1] ?? 0, list[i + 1] ?? 0);
    let still = 0,
      even = 0;
    for (let i = 0; i <= n; i += 1) {
      const moves = i < n && step[i] > 0.2;
      if (!moves && i < n) still += 1;
      else {
        if (still / fps >= 0.2) out.rests.push([time(i - still), time(i)]);
        if (moves && (still || i === 0)) out.starts.push(time(i));
        still = 0;
      }
      if (i === n) break;
      if (alone(step, i, 4)) out.jumps.push(time(i + 1)); // one frame does it all
      if (alone(grow, i, 0.03)) out.sizeJumps.push(time(i + 1));
      even = moves && i && Math.abs(step[i] - step[i - 1]) < 0.01 * step[i] ? even + 1 : 0;
      out.steady = Math.max(out.steady, +(even / fps).toFixed(2));
    }
    return out;
  });
}
/** For a fall: the change of speed, frame by frame. One steady number is gravity; near zero floats. */
export const pull = (at, name, from, to, fps = 60) =>
  Array.from({ length: Math.round((to - from) * fps) - 1 }, (_, i) => {
    const y = (k) => at(from + (i + k) / fps)[name].y;
    return Math.round((y(2) - 2 * y(1) + y(0)) * fps * fps);
  });
