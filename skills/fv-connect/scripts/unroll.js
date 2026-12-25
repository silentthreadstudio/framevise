/**
 * fvUnroll: a ring opens into a straight line, or a line rolls up, and its length never changes.
 *
 * Use: copy it into the scene's folder, <script src="unroll.js"></script> before move.js, then:
 *   path.setAttribute("d", fvUnroll.line({ x: 540, y: 1200, length: 1080, bend }));
 * `bend` 1 is a full ring standing on (x, y), 0 a straight line through it, below 0 it bends the
 * other way, so a spring that overshoots looks right by itself. `wave(s)` adds height at `s` px
 * from the middle. Works alone.
 */
globalThis.fvUnroll = (() => {
  function line({ x, y, length, bend, wave = () => 0, steps = 180 }) {
    const k = (bend * Math.PI * 2) / length;
    const points = [];
    for (let i = 0; i <= steps; i += 1) {
      const s = length * (i / steps - 0.5);
      const flat = Math.abs(k * length) < 1e-4;
      const across = flat ? s : Math.sin(k * s) / k;
      const up = flat ? 0 : (1 - Math.cos(k * s)) / k;
      points.push(`${(x + across).toFixed(2)} ${(y - up + wave(s)).toFixed(2)}`);
    }
    return `M${points.join("L")}${bend > 0.9999 ? "Z" : ""}`;
  }
  /** The radius of the ring that is as long as a line of `length`. */
  const radius = (length) => length / (Math.PI * 2);
  return { line, radius };
})();
