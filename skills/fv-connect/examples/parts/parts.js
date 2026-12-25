/**
 * fvParts: a thing made of counted parts becomes another thing made of the same parts.
 *
 * Use: copy it into the scene's folder, <script src="parts.js"></script> before move.js, then:
 *   const from = fvParts.box(300, 800, 40, 400);           // centre, width, height, degrees
 *   const to = fvParts.box(700, 1200, 900, 30);
 *   path.setAttribute("d", fvParts.draw(fvParts.between(from, to, u)));   // u from 0 to 1
 * A part is { x, y, turn, points }: a centre, a turn in degrees, and corners around that centre.
 * Two parts that meet must have the same number of corners, in the same order. Works alone.
 */
globalThis.fvParts = (() => {
  const box = (x, y, w, h, turn = 0) => ({
    x,
    y,
    turn,
    points: [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ],
  });

  /** Any corners, given where they are in the picture. The centre is their middle, or `pivot`. */
  const shape = (corners, pivot) => {
    const middle = (k) => corners.reduce((sum, c) => sum + c[k], 0) / corners.length;
    const [x, y] = pivot ?? [middle(0), middle(1)];
    return { x, y, turn: 0, points: corners.map(([cx, cy]) => [cx - x, cy - y]) };
  };

  /**
   * The part on its way. It turns as a stiff thing while its corners move, so it never thins out
   * in the middle as corners moved on straight lines do. `bow` bends its way sideways, in px.
   */
  function between(a, b, u, bow = 0) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const far = Math.hypot(dx, dy) || 1;
    const side = 4 * u * (1 - u) * bow;
    return {
      x: a.x + dx * u - (dy / far) * side,
      y: a.y + dy * u + (dx / far) * side,
      turn: a.turn + (b.turn - a.turn) * u,
      points: a.points.map((p, i) => p.map((v, k) => v + (b.points[i][k] - v) * u)),
    };
  }

  /** Where the corners are in the picture. */
  function corners({ x, y, turn, points }) {
    const c = Math.cos((turn * Math.PI) / 180);
    const s = Math.sin((turn * Math.PI) / 180);
    return points.map(([px, py]) => [x + px * c - py * s, y + px * s + py * c]);
  }

  /** The path string. For soft corners give the path a stroke of its own colour, round joins. */
  const draw = (part) =>
    `M${corners(part)
      .map((p) => p.map((v) => v.toFixed(2)).join(" "))
      .join("L")}Z`;

  return { box, shape, between, corners, draw };
})();
