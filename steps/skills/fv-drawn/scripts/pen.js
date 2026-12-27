// A pen: every line is a filled ribbon whose way and width wobble with a seed. Canvas 2D, no library.
// ink(g, points, width, seed, {col, amp, taper, closed, press}) draws a line;
// press 1 = a brush: down strokes heavy, flat ones thin. 0 = a marker, for furniture and frames. shape() fills and outlines; fill() only fills.
// curve(points) makes a soft line through a few points; oval(x, y, rx, ry) a drawn circle; upTo(points, k) the first part of a line.
// beat(t) is the drawing we are in, 12 a second: use it as the moment for poses. alive(t) changes the seed 8 times a second for a trembling line.
export const beat = (t, rate = 12) => Math.floor(t * rate + 1e-6) / rate;
export const alive = (t, seed = 1, rate = 8) => seed + 100 * (Math.floor(t * rate + 1e-6) % 7);
export function upTo(p, k) {
  if (k >= 1) return p;
  const L = [0];
  for (let i = 1; i < p.length; i++)
    L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const d = Math.max(0, k) * L.at(-1);
  let i = 1;
  while (i < p.length - 1 && L[i] < d) i++;
  const u = (d - L[i - 1]) / (L[i] - L[i - 1] || 1);
  return [
    ...p.slice(0, i),
    [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * u, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * u],
  ];
}
const h = (i, s) => {
  const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
export const vnoise = (x, s) => {
  const i = Math.floor(x),
    f = x - i,
    u = f * f * (3 - 2 * f);
  return h(i, s) * (1 - u) + h(i + 1, s) * u - 0.5;
};

// Catmull-Rom through control points, returned densely
export function curve(p, closed = false, step = 5) {
  const n = p.length,
    out = [],
    at = (i) => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = at(i - 1),
      b = at(i),
      c = at(i + 1),
      d = at(i + 2),
      m = Math.max(2, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    for (let j = 0; j < m; j++) {
      const t = j / m,
        t2 = t * t,
        t3 = t2 * t;
      out.push(
        [0, 1].map(
          (k) =>
            0.5 *
            (2 * b[k] +
              (-a[k] + c[k]) * t +
              (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 +
              (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * t3),
        ),
      );
    }
  }
  if (!closed) out.push(p[n - 1]);
  return out;
}
export const oval = (x, y, rx, ry, rot = 0, a0 = 0, a1 = Math.PI * 2) => {
  const out = [],
    n = Math.max(12, Math.ceil((Math.abs(a1 - a0) * Math.max(rx, ry)) / 6)),
    c = Math.cos(rot),
    s = Math.sin(rot);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n,
      u = Math.cos(a) * rx,
      v = Math.sin(a) * ry;
    out.push([x + u * c - v * s, y + u * s + v * c]);
  }
  return out;
};
export function wob(pts, seed, amp = 1.8) {
  let len = 0;
  return pts.map((p, i) => {
    if (i) len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    return [p[0] + vnoise(len / 46, seed) * amp * 2, p[1] + vnoise(len / 46, seed + 9) * amp * 2];
  });
}
export function path(g, pts) {
  g.beginPath();
  for (const [i, p] of pts.entries()) i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]);
}
export function fill(g, pts, col, seed, amp) {
  path(g, seed === undefined ? pts : wob(pts, seed, amp));
  g.closePath();
  g.fillStyle = col;
  g.fill();
}
export function ink(
  g,
  pts,
  w,
  seed,
  { col = "#0d0c0b", amp = 1.6, taper = true, closed = false, press = 0 } = {},
) {
  const p = wob(closed ? [...pts, pts[0], pts[1] || pts[0]] : pts, seed, amp),
    n = p.length,
    L = [],
    R = [];
  let len = 0;
  for (let i = 0; i < n; i++) {
    const a = p[Math.max(0, i - 1)],
      b = p[Math.min(n - 1, i + 1)],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      d = Math.hypot(dx, dy) || 1;
    if (i) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    let r =
      (w / 2) *
      (1 + vnoise(len / 70, seed + 3) * 0.75) *
      (press ? 1 + press * (0.62 + 0.62 * Math.abs(dy / d) ** 1.7 - 1) : 1);
    if (taper && !closed) r *= 0.3 + 0.7 * Math.min(1, Math.min(i, n - 1 - i) / (n * 0.18 + 1));
    L.push([p[i][0] - (dy / d) * r, p[i][1] + (dx / d) * r]);
    R.push([p[i][0] + (dy / d) * r, p[i][1] - (dx / d) * r]);
  }
  g.fillStyle = col;
  g.beginPath();
  for (const [i, q] of L.entries()) i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]);
  for (let i = n - 1; i >= 0; i--) g.lineTo(R[i][0], R[i][1]);
  g.closePath();
  g.fill("nonzero");
  if (!closed)
    for (const i of [0, n - 1]) {
      g.beginPath();
      g.arc(p[i][0], p[i][1], Math.hypot(L[i][0] - R[i][0], L[i][1] - R[i][1]) / 2, 0, 7);
      g.fill();
    }
}
export function shape(g, pts, col, w, seed, amp = 1.6) {
  fill(g, pts, col, seed, amp);
  ink(g, pts, w, seed, { closed: true, amp });
}
