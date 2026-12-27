// When each thing of a group starts: in a row with shrinking gaps, or as a wave from the place that caused it.
globalThis.fvOrder = (() => {
  // n starts within `total` seconds. shrink 1: equal gaps; 0.6: the later ones come closer together
  const row = (n, { total = 0.35, shrink = 0.7 } = {}) =>
    Array.from({ length: n }, (_, i) => (n < 2 ? 0 : total * (i / (n - 1)) ** shrink));
  // things and from: { x, y } in px. speed: px a second. loose: up to this many seconds of fixed difference between them
  const wave = (things, from, { speed = 4200, loose = 0 } = {}) =>
    things.map(
      (p, i) => Math.hypot(p.x - from.x, p.y - from.y) / speed + loose * ((i * 0.6180339887) % 1),
    );
  return { row, wave };
})();
