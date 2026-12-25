/**
 * fvRepeat: one part, many copies, each with its own turn and its own moment.
 *
 * Use: copy it into the scene's folder, <script src="repeat.js"></script> before move.js, then:
 *   fvRepeat.fan(24, (i) => spring(t - 1 - i * 0.03), { step: 15 }).forEach((c, i) =>
 *     copies[i].setAttribute("transform", c.transform));         // around the group's 0, 0
 * Works alone.
 */
globalThis.fvRepeat = (() => {
  /**
   * `count` copies around one point. `open(i)` is how far copy `i` has gone, 0 to 1 (it may pass
   * 1). `step`: degrees from one copy to the next. `shrink`: size of each against the one before.
   * `out`: px from the centre, `grow`: px more for each copy.
   */
  function fan(count, open, { step, shrink = 1, out = 0, grow = 0, start = -90 }) {
    let turn = start;
    return Array.from({ length: count }, (_, i) => {
      const u = open(i);
      // Each copy hangs on the one before it, so the whole fan unfolds and never tears.
      if (i > 0) turn += step * u;
      const size = Math.max(0.0001, 1 + (shrink ** i - 1) * u);
      const far = out + grow * i * u;
      return {
        turn,
        size,
        out: far,
        transform: `rotate(${turn.toFixed(3)}) translate(${far.toFixed(2)} 0) scale(${size.toFixed(4)})`,
      };
    });
  }

  return { fan };
})();
