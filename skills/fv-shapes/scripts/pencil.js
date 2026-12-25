/**
 * fvPencil: a shaky pencil drawing with a dial. At `shake` 1 it is a sketch, at 0 the exact
 * shape, and in between the very same strokes straighten: nothing is drawn again.
 *
 * Use: copy it into the scene's folder, <script src="pencil.js"></script> before move.js, then:
 *   const strokes = fvPencil.box(200, 400, 680, 500);      // or circle(), or your own points
 *   path.setAttribute("d", fvPencil.sketch(strokes, { seed: 7, shake }));   // a stroke, no fill
 * A stroke is a list of points [[x, y], …] from one corner to the next. A negative `shake` bends
 * the lines the other way, so a spring that overshoots makes them twang. Works alone.
 */
globalThis.fvPencil = (() => {
  /** An irregular number from -1 to 1, the same for the same three numbers. */
  function odd(seed, i, k) {
    let n =
      Math.imul(seed + 11, 0x9e3779b1) ^
      Math.imul(i + 1, 0x85ebca6b) ^
      Math.imul(k + 1, 0xc2b2ae35);
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
    n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
    return ((n ^ (n >>> 15)) >>> 0) / 2147483648 - 1;
  }

  const box = (x, y, w, h) => {
    const c = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    return c.map((p, i) => [p, c[(i + 1) % 4]]);
  };
  /** One round stroke that runs a little past its own start, as a hand does. */
  const circle = (x, y, r, start = -1.9) => [
    Array.from({ length: 61 }, (_, i) => {
      const a = start + (i / 60) * Math.PI * 2;
      return [x + r * Math.cos(a), y + r * Math.sin(a)];
    }),
  ];

  /** The same line in even steps, so that a two-point side can bend too. */
  function even(points, gap = 14) {
    const out = [];
    for (let i = 1; i < points.length; i += 1) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / gap));
      for (let j = 0; j < n; j += 1) out.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n]);
    }
    out.push(points[points.length - 1]);
    return out;
  }

  /**
   * `size` is how far off a line may be, px. `passes`: a hand goes over a line twice. Each pass
   * has a slow bow, a smaller wander, and ends that miss the corner by a little.
   */
  function sketch(strokes, { seed = 1, shake = 1, size = 7, passes = 2 } = {}) {
    let d = "";
    strokes.forEach((stroke, s) => {
      const points = even(stroke);
      const n = points.length - 1;
      for (let pass = 0; pass < passes; pass += 1) {
        const id = s * 7 + pass;
        const bow = odd(seed, id, 0);
        const phase = [1, 2, 3].map((k) => odd(seed, id, k) * Math.PI);
        const past = [4, 5].map((k) => 1 + odd(seed, id, k));
        const miss = [6, 7, 8, 9].map((k) => odd(seed, id, k) * 0.7);
        d += points
          .map(([x, y], i) => {
            const u = i / n;
            const [ax, ay] = points[Math.max(0, i - 1)];
            const [bx, by] = points[Math.min(n, i + 1)];
            const long = Math.hypot(bx - ax, by - ay) || 1;
            const [tx, ty] = [(bx - ax) / long, (by - ay) / long];
            const px = u * n * 14;
            const wander =
              0.9 * bow * Math.sin(Math.PI * u) +
              0.42 * Math.sin(px / 61 + phase[0]) +
              0.24 * Math.sin(px / 27 + phase[1]) +
              0.1 * Math.sin(px / 11 + phase[2]);
            // The first and last stretch shoot past the corner; the middle keeps its place.
            const along = (u > 0.5 ? past[1] : -past[0]) * 1.5 * Math.abs(2 * u - 1) ** 6;
            const amount = size * shake;
            const ox = miss[0] * (1 - u) + miss[1] * u;
            const oy = miss[2] * (1 - u) + miss[3] * u;
            const fx = x + amount * (ox - ty * wander + tx * along);
            const fy = y + amount * (oy + tx * wander + ty * along);
            return `${i ? "L" : "M"}${fx.toFixed(2)} ${fy.toFixed(2)}`;
          })
          .join("");
      }
    });
    return d;
  }

  return { box, circle, sketch };
})();
