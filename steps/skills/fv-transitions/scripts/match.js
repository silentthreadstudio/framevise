// Lays a thing of scene A on a thing of scene B with one camera move, cut on its fastest frame.
// a and b: two points of the same shape in each scene, in screen pixels: [[x, y], [x, y]].
// const m = match(a, b); in A draw with m.a(k), in B with m.b(k), k from 0 to 1; change scene at k = .5.
// Each gives {x, y, zoom, turn}: ctx.translate(x, y); ctx.rotate(turn); ctx.scale(zoom, zoom); then draw the scene as always.
export function match(a, b, ease = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2)) {
  const pair = ([p, q]) => ({
    x: (p[0] + q[0]) / 2,
    y: (p[1] + q[1]) / 2,
    size: Math.hypot(q[0] - p[0], q[1] - p[1]),
    turn: Math.atan2(q[1] - p[1], q[0] - p[0]),
  });
  const A = pair(a),
    B = pair(b),
    d = Math.atan2(Math.sin(B.turn - A.turn), Math.cos(B.turn - A.turn));
  // Where the shape is at k. Size goes in ratios: from 1 to 2 looks as fast as from 2 to 4.
  const at = (k) => {
    const e = ease(k);
    return {
      x: A.x + (B.x - A.x) * e,
      y: A.y + (B.y - A.y) * e,
      size: A.size * (B.size / A.size) ** e,
      turn: A.turn + d * e,
    };
  };
  const from = (S) => (k) => {
    const now = at(k),
      zoom = now.size / S.size,
      turn = now.turn - S.turn,
      c = Math.cos(turn) * zoom,
      s = Math.sin(turn) * zoom;
    return { x: now.x - (S.x * c - S.y * s), y: now.y - (S.x * s + S.y * c), zoom, turn };
  };
  return { a: from(A), b: from(B), at };
}
