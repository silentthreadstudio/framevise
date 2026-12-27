// One line with several jobs, and a camera that keeps a place in sight. Points are [x, y].
// along(points, k)  where is k (0..1) on the line, and the part up to there: { p, head }
// into(points, shapes, amounts)  the same points as other shapes. shapes: (share 0..1, i) => [x, y]; amounts 0..1, one after another
// straight(a, b), ring(cx, cy, r)  shapes for into()
// coil(x, y, length, k)  a straight line (k 0) bends into a ring (k 1) without getting shorter; (x, y) is its middle. Use it instead of mixing straight into ring, which makes a knot.
// hold(A, B, k, place)  camera from A to B; place (map point) glides on the screen and never leaves it. A, B: { at: [map x, y], on: [screen x, y], zoom }
// nice(max)  a round end for an axis.   count(k, from, to, digits)  a number that runs and ends exactly
const mix = (a, b, k) => a + (b - a) * k;
const lengths = (p) => {
  const L = [0];
  for (let i = 1; i < p.length; i++)
    L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  return L;
};
export function along(p, k) {
  const L = lengths(p),
    d = Math.min(1, Math.max(0, k)) * L.at(-1);
  let i = 1;
  while (i < p.length - 1 && L[i] < d) i++;
  const u = (d - L[i - 1]) / (L[i] - L[i - 1] || 1),
    q = [mix(p[i - 1][0], p[i][0], u), mix(p[i - 1][1], p[i][1], u)];
  return { p: q, head: [...p.slice(0, i), q] };
}
export function into(p, shapes, amounts) {
  const L = lengths(p),
    all = L.at(-1);
  return p.map((q, i) =>
    shapes.reduce((a, s, n) => {
      const b = s(L[i] / all, i);
      return [mix(a[0], b[0], amounts[n]), mix(a[1], b[1], amounts[n])];
    }, q),
  );
}
export const straight = (a, b) => (f) => [mix(a[0], b[0], f), mix(a[1], b[1], f)];
export const ring = (x, y, r) => (f) => [
  x + r * Math.sin(2 * Math.PI * f),
  y - r * Math.cos(2 * Math.PI * f),
];
export const coil = (x, y, len, k) => (f) => {
  const a = 2 * Math.PI * k * (f - 0.5),
    r = len / (2 * Math.PI * Math.max(k, 1e-6));
  return k < 1e-4 ? [x + len * (f - 0.5), y] : [x + r * Math.sin(a), y - r * (1 - Math.cos(a))];
};
export function hold(A, B, k, place = B.at, W = 1080, H = 1350) {
  const free = (c) => ({
      x: c.at[0] - (c.on[0] - W / 2) / c.zoom,
      y: c.at[1] - (c.on[1] - H / 2) / c.zoom,
      zoom: c.zoom,
    }),
    a = free(A),
    b = free(B),
    zoom = a.zoom * (b.zoom / a.zoom) ** k;
  const see = (c) => [(place[0] - c.x) * c.zoom + W / 2, (place[1] - c.y) * c.zoom + H / 2],
    s = see(a),
    e = see(b);
  const x = place[0] - (mix(s[0], e[0], k) - W / 2) / zoom,
    y = place[1] - (mix(s[1], e[1], k) - H / 2) / zoom;
  return { x, y, zoom, put: ([u, v]) => [(u - x) * zoom + W / 2, (v - y) * zoom + H / 2] };
}
export const nice = (max) => {
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * p >= max) * p;
};
export const count = (k, from, to, digits = 0) =>
  (k >= 1 ? to : mix(from, to, Math.max(0, k))).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
