/**
 * fvInk: a written line whose width answers to the hand: heavy going down, light going up,
 * slow in the curves.
 *
 * Use: copy it into the scene's folder, <script src="ink.js"></script> before move.js, then:
 *   const word = fvInk.write([[x, y], …], { from: 0.5, to: 2.4, thin: 6, thick: 26 });   // once
 *   path.setAttribute("d", word.ink(t));   // a filled shape, no stroke
 *   const pen = word.tip(t);               // { x, y } where the pen is, before and after too
 * Put the points where a hand would turn: about one for each bend. Works alone.
 */
globalThis.fvInk = (() => {
  const clamp = (v) => Math.min(1, Math.max(0, v));

  /** A smooth line through hand-placed points, a sample every `gap` px. */
  function through(points, gap = 4) {
    const n = points.length;
    const far = (a, b) => Math.max(0.01, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const lean = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      const da = far(a, p);
      const db = far(p, b);
      return [0, 1].map((k) => {
        if (i === 0) return (b[k] - p[k]) / db;
        if (i === n - 1) return (p[k] - a[k]) / da;
        return (((p[k] - a[k]) / da) * db + ((b[k] - p[k]) / db) * da) / (da + db);
      });
    });
    const out = [];
    for (let i = 0; i < n - 1; i += 1) {
      const long = far(points[i], points[i + 1]);
      const steps = Math.max(1, Math.round(long / gap));
      for (let j = 0; j < steps; j += 1) {
        const u = j / steps;
        const v = 1 - u;
        out.push(
          [0, 1].map(
            (k) =>
              v * v * (1 + 2 * u) * points[i][k] +
              u * u * (3 - 2 * u) * points[i + 1][k] +
              long * (u * v * v * lean[i][k] - u * u * v * lean[i + 1][k]),
          ),
        );
      }
    }
    out.push(points[n - 1]);
    return out;
  }

  /**
   * The shape of a line with a width at each point: a disc at every point and a plate between each
   * two, all wound the same way. It never tears in a tight curve, as an offset outline does.
   */
  function shape(points, widths) {
    const f = (v) => v.toFixed(1);
    let d = "";
    points.forEach(([x, y], i) => {
      const r = widths[i] / 2;
      if (r < 0.05) return;
      d += `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 1 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 1 ${f(-2 * r)} 0Z`;
      if (i === 0) return;
      const [px, py] = points[i - 1];
      const pr = widths[i - 1] / 2;
      const long = Math.hypot(x - px, y - py) || 1;
      const nx = (y - py) / long;
      const ny = (px - x) / long;
      d +=
        `M${f(px + nx * pr)} ${f(py + ny * pr)}L${f(x + nx * r)} ${f(y + ny * r)}` +
        `L${f(x - nx * r)} ${f(y - ny * r)}L${f(px - nx * pr)} ${f(py - ny * pr)}Z`;
    });
    return d;
  }

  function write(hand, { from, to, thin = 6, thick = 26, taper = 60 }) {
    const points = through(hand);
    const n = points.length;
    const look = (i) => points[Math.min(n - 1, Math.max(0, i))];
    const raw = points.map(([x, y], i) => {
      const [ax, ay] = look(i - 4);
      const [bx, by] = look(i + 4);
      const bend = Math.abs(
        Math.atan2(
          (x - ax) * (by - y) - (y - ay) * (bx - x),
          (x - ax) * (bx - x) + (y - ay) * (by - y),
        ),
      );
      const down = Math.max(0, (by - ay) / (Math.hypot(bx - ax, by - ay) || 1));
      return { speed: 1 / (1 + 2 * bend), press: 0.85 * down ** 1.4 + 0.15 * Math.min(1, bend) };
    });
    // A hand changes its pressure slowly: average it over the neighbours.
    const press = raw.map((_, i) => {
      let sum = 0;
      for (let k = -7; k <= 7; k += 1) sum += raw[Math.min(n - 1, Math.max(0, i + k))].press;
      return sum / 15;
    });
    const far = [0];
    const clock = [0];
    for (let i = 1; i < n; i += 1) {
      const step = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      far.push(far[i - 1] + step);
      clock.push(clock[i - 1] + step / raw[i].speed);
    }
    const end = far[n - 1];
    const widths = press.map((p, i) => {
      const ends = clamp(far[i] / taper) * clamp((end - far[i]) / taper);
      return (thin + (thick - thin) * p) * (0.3 + 0.7 * Math.sqrt(ends));
    });

    /** What is written at `t`, with the exact place of the pen as its last point. */
    function until(t) {
      const want = clamp((t - from) / (to - from)) * clock[n - 1];
      let i = 1;
      while (i < n - 1 && clock[i] < want) i += 1;
      const u = clamp((want - clock[i - 1]) / (clock[i] - clock[i - 1]));
      const last = [0, 1].map((k) => points[i - 1][k] + (points[i][k] - points[i - 1][k]) * u);
      return { i, last, width: widths[i - 1] + (widths[i] - widths[i - 1]) * u };
    }
    const ink = (t) => {
      if (t <= from) return "";
      const { i, last, width } = until(t);
      return shape([...points.slice(0, i), last], [...widths.slice(0, i), width]);
    };
    const tip = (t) => {
      const [x, y] = until(t).last;
      return { x, y };
    };
    return { ink, tip, points };
  }

  return { through, shape, write };
})();
