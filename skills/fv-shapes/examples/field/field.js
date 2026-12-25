/**
 * fvField: many lines make room for a body that passes through them, as water does for a stone.
 *
 * Use: copy it into the scene's folder, <script src="field.js"></script> before move.js, then:
 *   const body = { x: 540, y: 1400 - 300 * t, r: 150 };                    // worked out from t
 *   lines.forEach((path, i) => path.setAttribute("d",
 *     fvField.line(i * 22, body, { from: -20, to: 1100 })));
 * The lines lie flat and never cross. Lines in the body's own way slip over it one by one, so draw
 * the body last. Works alone.
 */
globalThis.fvField = (() => {
  /**
   * The height of a line that lies `rest` px from the body's middle when nothing is there, `x` px
   * along from it. It is the path water takes round a round post: Y (1 - r² / (x² + Y²)) = rest.
   */
  function around(x, rest, r) {
    if (r <= 0) return rest;
    const side = rest < 0 ? -1 : 1;
    const want = Math.abs(rest);
    let low = Math.max(want, Math.sqrt(Math.max(0, r * r - x * x)));
    let high = want + r;
    for (let i = 0; i < 26; i += 1) {
      const y = (low + high) / 2;
      if (y * (1 - (r * r) / (x * x + y * y)) < want) low = y;
      else high = y;
    }
    return side * ((low + high) / 2);
  }

  function line(y, body, { from, to, step = 10 }) {
    let d = "";
    for (let x = from; x <= to; x += step) {
      const high = body.y + around(x - body.x, y - body.y, body.r);
      d += `${d ? "L" : "M"}${x} ${high.toFixed(2)}`;
    }
    return d;
  }

  return { around, line };
})();
