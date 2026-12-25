/**
 * fvOutline: one closed outline becomes another, for two shapes that are already alike.
 *
 * Use: copy it into the scene's folder, <script src="outline.js"></script> before move.js, then:
 *   const change = fvOutline.pair("M…Z", "M…Z");           // once, outside the draw
 *   path.setAttribute("d", change(u));                     // each frame, u from 0 to 1
 * Draw both outlines from the same corner and in the same direction: the first point of one goes
 * to the first point of the other. One closed line each: no holes, no second piece.
 * `marks` pins more places: [[0.25, 0.3]] sends the point a quarter of the way round the first to
 * the point 0.3 of the way round the second. Needs a browser. Works alone.
 */
globalThis.fvOutline = (() => {
  const NS = "http://www.w3.org/2000/svg";

  function walker(d) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    const long = path.getTotalLength();
    return (share) => {
      const p = path.getPointAtLength(share * long);
      return [p.x, p.y];
    };
  }

  /** The area with its sign: it tells which way round an outline is drawn. */
  const signed = (points) =>
    points.reduce((sum, [x, y], i) => {
      const [nx, ny] = points[(i + 1) % points.length];
      return sum + x * ny - nx * y;
    }, 0);

  function pair(first, second, { marks = [], count = 240 } = {}) {
    const a = walker(first);
    const b = walker(second);
    const pins = [[0, 0], ...marks, [1, 1]];
    const from = [];
    const to = [];
    for (let leg = 1; leg < pins.length; leg += 1) {
      const [a0, b0] = pins[leg - 1];
      const [a1, b1] = pins[leg];
      const n = Math.max(2, Math.round((count * (a1 - a0 + b1 - b0)) / 2));
      for (let i = 0; i < n; i += 1) {
        from.push(a(a0 + ((a1 - a0) * i) / n));
        to.push(b(b0 + ((b1 - b0) * i) / n));
      }
    }
    if (signed(from) * signed(to) < 0) {
      throw new Error("fvOutline: the two outlines run in opposite directions; turn one round");
    }
    return (u) =>
      `M${from
        .map(
          ([x, y], i) =>
            `${(x + (to[i][0] - x) * u).toFixed(2)} ${(y + (to[i][1] - y) * u).toFixed(2)}`,
        )
        .join("L")}Z`;
  }

  return { pair };
})();
