// Easing curves: how much of the way is done (0 to 1) at each part of the time (0 to 1). Outside 0 to 1 they stay at the end.
globalThis.fvEase = (() => {
  // cubic-bezier(x1, y1, x2, y2), the same four numbers as in CSS
  const bezier = (x1, y1, x2, y2) => {
    const at = (a, b, u) => ((1 - 3 * b + 3 * a) * u + (3 * b - 6 * a)) * u * u + 3 * a * u;
    return (k) => {
      if (!(k > 0)) return 0;
      if (k >= 1) return 1;
      let lo = 0,
        hi = 1,
        u = k;
      for (let i = 0; i < 40; i++) {
        u = (lo + hi) / 2;
        if (at(x1, x2, u) < k) lo = u;
        else hi = u;
      }
      return at(y1, y2, u);
    };
  };
  return {
    bezier,
    arrive: bezier(0.16, 1, 0.3, 1),
    leave: bezier(0.7, 0, 0.84, 0),
    travel: bezier(0.65, 0, 0.35, 1),
    soft: bezier(0.4, 0, 0.2, 1),
    windup: bezier(0.5, -0.35, 0.2, 1),
    past: bezier(0.2, 1.45, 0.35, 1),
    constant: (k) => Math.min(1, Math.max(0, k)),
  };
})();
