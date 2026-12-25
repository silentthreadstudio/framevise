/**
 * fvString: a line with a body: a string that is held, hit or plucked, and a rope that hangs.
 *
 * Use: copy it into the scene's folder, <script src="string.js"></script> before move.js, then:
 *   path.setAttribute("d", fvString.tight([90, 900], [990, 900],
 *     (u) => depth * fvString.press(u, 0.4)));                  // held down at 0.4 of its length
 *   …(u) => depth * fvString.pluck(u, since, { at: 0.4, hz: 5 })          // let go: it sings
 *   path.setAttribute("d", fvString.hang([90, 500], [990, 500], 1200));   // 1200 px of rope
 * `since` is seconds since it was let go. Works alone.
 */
globalThis.fvString = (() => {
  const point = (x, y) => `${x.toFixed(2)} ${y.toFixed(2)}`;

  /** Held down at `at`: two straight sides, 1 at the finger. */
  const press = (u, at) => (u < at ? u / at : (1 - u) / (1 - at));

  /** The string's simple waves added up, each quicker than the last and sooner gone. */
  function waves(u, since, { at, hz = 5, loss = 2.2 }, swing) {
    const s = Math.max(0, since);
    let y = 0;
    for (let n = 1; n <= 24; n += 1) {
      const share = (2 * Math.sin(n * Math.PI * at)) / (n * n * Math.PI ** 2 * at * (1 - at));
      const quiet = Math.exp(-loss * s * (0.4 + 0.6 * n));
      y += share * Math.sin(n * Math.PI * u) * swing(2 * Math.PI * hz * n * s) * quiet;
    }
    return y;
  }
  /** After it was held and let go: at `since` 0 it is the held shape. `hz`: the slowest wave. */
  const pluck = (u, since, how) => waves(u, since, how, Math.cos);
  /** After it threw something off: at `since` 0 it is straight and at its fastest. */
  const strike = (u, since, how) => waves(u, since, how, Math.sin);

  /** A tight line from a to b, moved sideways by `off(u)` px, u from 0 to 1 along it. */
  function tight(a, b, off, steps = 120) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy);
    const points = Array.from({ length: steps + 1 }, (_, i) => {
      const u = i / steps;
      const o = off(u);
      return point(a[0] + dx * u - (dy / long) * o, a[1] + dy * u + (dx / long) * o);
    });
    return `M${points.join("L")}`;
  }

  /**
   * A rope of a fixed length hanging between two places. Pull the ends apart and it rises by
   * itself; when they are as far as it is long, it is straight.
   */
  function hang(a, b, length, steps = 80) {
    const [left, right] = a[0] <= b[0] ? [a, b] : [b, a];
    const wide = Math.max(0.5, right[0] - left[0]);
    const drop = right[1] - left[1];
    if (length <= Math.hypot(wide, drop) * 1.0002) return `M${point(...a)}L${point(...b)}`;
    // How curved: the k for which a chain across `wide` is exactly `length` long.
    const want = Math.sqrt(length * length - drop * drop) / wide;
    let low = 1e-4;
    let high = 40;
    for (let i = 0; i < 60; i += 1) {
      const k = (low + high) / 2;
      if (Math.sinh(k) / k < want) low = k;
      else high = k;
    }
    const k = (low + high) / 2;
    const c = wide / (2 * k);
    const shift = c * Math.asinh(drop / (2 * c * Math.sinh(k)));
    const height = (x) => -c * Math.cosh((x - wide / 2 - shift) / c);
    // y grows downwards, so a chain is an upside-down cosh; `shift` tips it when one end is lower.
    const base = left[1] - height(0);
    const points = Array.from({ length: steps + 1 }, (_, i) => {
      const x = (wide * i) / steps;
      return point(left[0] + x, base + height(x));
    });
    return `M${points.join("L")}`;
  }

  return { press, pluck, strike, tight, hang };
})();
