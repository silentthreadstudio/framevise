/**
 * fvBlob: round things that part and join, with a neck between them and nothing gained or lost.
 *
 * Use: copy it into the scene's folder, <script src="blob.js"></script> before move.js, then:
 *   const { r, neck } = fvBlob.halves(200, d, 560);        // one disc of radius 200 in two halves
 *   // two circles of radius r, d px apart along the x axis, their middle at 0, 0; neck: a path
 *   const bridge = fvBlob.neck({ x, y, r }, { x, y, r }, reach);          // any two circles
 * `reach` is the distance at which the neck lets go. Fill circles and neck with one colour.
 * Works alone.
 */
globalThis.fvBlob = (() => {
  const f = (v) => v.toFixed(2);

  /**
   * The neck's side is an arc that touches both circles. Its radius is looked for so that the
   * neck is `half` thick at its thinnest: thick while the two are close, nothing at `reach`.
   */
  function side(r1, r2, d, half) {
    const top = (q) => {
      const x = (d * d + (r1 + q) ** 2 - (r2 + q) ** 2) / (2 * d);
      return [x, Math.sqrt(Math.max(0, (r1 + q) ** 2 - x * x))];
    };
    let low = Math.max(0, (d - r1 - r2) / 2);
    let high = 200000;
    for (let i = 0; i < 60; i += 1) {
      const q = (low + high) / 2;
      const [x, y] = top(q);
      if (y - q < half && x < d) low = q;
      else high = q;
    }
    const [x, y] = top(low);
    return { q: low, x, y };
  }

  const thickness = (r1, r2, d, reach) => Math.min(r1, r2) * (1 - (d / reach) ** 2);

  /** The path between two circles { x, y, r }; "" once they are apart, or one inside the other. */
  function neck(a, b, reach) {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d >= reach || a.r <= 0 || b.r <= 0 || d <= Math.abs(a.r - b.r) + 0.5) return "";
    const { q, x, y } = side(a.r, b.r, d, thickness(a.r, b.r, d, reach));
    if (q < 0.5) return "";
    const [ux, uy] = [(b.x - a.x) / d, (b.y - a.y) / d];
    // Along the line between the centres, and across it, to the picture.
    const at = (along, across) =>
      `${f(a.x + along * ux - across * uy)} ${f(a.y + along * uy + across * ux)}`;
    const ka = a.r / (a.r + q);
    const kb = b.r / (b.r + q);
    const on = [x * ka, y * ka];
    const off = [d + (x - d) * kb, y * kb];
    return (
      `M${at(on[0], on[1])}A${f(q)} ${f(q)} 0 0 1 ${at(off[0], off[1])}` +
      `L${at(off[0], -off[1])}A${f(q)} ${f(q)} 0 0 1 ${at(on[0], -on[1])}Z`
    );
  }

  /** The area of two circles of radius r at distance d with their neck, summed in thin slices. */
  function area(r, d, reach) {
    const n = 160;
    const bent = d > 0.5 && d < reach ? side(r, r, d, thickness(r, r, d, reach)) : null;
    const wide = d / 2 + r;
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const x = ((i + 0.5) / n) * wide;
      let high = Math.sqrt(Math.max(0, r * r - (x - d / 2) ** 2));
      if (bent && x < (d / 2) * (bent.q / (r + bent.q))) {
        high = Math.max(high, bent.y - Math.sqrt(Math.max(0, bent.q ** 2 - x * x)));
      }
      sum += high;
    }
    return (sum * 4 * wide) / n;
  }

  /**
   * One disc of radius `r` as two halves whose centres are `d` apart, area kept to a few parts in
   * a hundred, neck counted.
   * Give each half its own turn: place both circles and the neck in a group and rotate that.
   */
  function halves(r, d, reach) {
    const want = Math.PI * r * r;
    let low = r * Math.SQRT1_2 * 0.8;
    let high = r;
    for (let i = 0; i < 30; i += 1) {
      const m = (low + high) / 2;
      if (area(m, d, reach) > want) high = m;
      else low = m;
    }
    // The last of the neck runs back into the halves before it lets go, so neither jumps in size.
    const late = Math.min(1, Math.max(0, (d / reach - 0.85) / 0.15));
    const half = (low + high) / 2 + (r * Math.SQRT1_2 - (low + high) / 2) * late * late;
    return {
      r: half,
      neck: neck({ x: -d / 2, y: 0, r: half }, { x: d / 2, y: 0, r: half }, reach),
    };
  }

  return { neck, halves };
})();
