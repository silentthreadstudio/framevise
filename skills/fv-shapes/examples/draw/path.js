/**
 * fvPath: a place, a direction and a believable speed along a drawn line.
 *
 * Use: copy it into the scene's folder, <script src="path.js"></script> before move.js, then:
 *   const line = fvPath.measure("M100 900 C300 200 700 200 980 900");   // once, outside the draw
 *   const run = fvPath.pace(line, (p) => 300 + p.y);                      // once: px a second at p
 *   const p = line.at(run.way(t - 1));                                    // each frame
 *   // p.x, p.y, p.turn (degrees, 0 is to the right); line.piece(0, share) draws it so far
 * Works alone. A path string needs a browser; a list of points [[x, y], …] works anywhere.
 */
globalThis.fvPath = (() => {
  const NS = "http://www.w3.org/2000/svg";

  /** Points along a path string, about `gap` px apart. */
  function sampled(d, gap) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    const long = path.getTotalLength();
    const n = Math.max(2, Math.ceil(long / gap));
    return Array.from({ length: n + 1 }, (_, i) => {
      const p = path.getPointAtLength((long * i) / n);
      return [p.x, p.y];
    });
  }

  /** The last index whose value is not over `want`, in a list that only grows. */
  function below(list, want) {
    let low = 0;
    let high = list.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (list[middle] <= want) low = middle;
      else high = middle;
    }
    return low;
  }

  /** Turns a path string or points into a line you can ask: `length`, and `at(share)`. */
  function measure(source, gap = 3) {
    const points = typeof source === "string" ? sampled(source, gap) : source;
    const far = [0];
    for (let i = 1; i < points.length; i += 1) {
      const [x, y] = points[i];
      far.push(far[i - 1] + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]));
    }
    const length = far[far.length - 1];
    const place = (px) => {
      const want = Math.min(length, Math.max(0, px));
      const i = below(far, want);
      const u = (want - far[i]) / (far[i + 1] - far[i] || 1);
      return [0, 1].map((k) => points[i][k] + (points[i + 1][k] - points[i][k]) * u);
    };
    /** `share` 0 to 1 of the way. The direction is taken over 12 px, so a corner turns softly. */
    const at = (share) => {
      const px = share * length;
      const [x, y] = place(px);
      const [ax, ay] = place(px - 6);
      const [bx, by] = place(px + 6);
      return { x, y, turn: (Math.atan2(by - ay, bx - ax) * 180) / Math.PI };
    };
    /**
     * The path string of the stretch between two shares: a line that draws itself, a dash that
     * runs, a tail that follows. "" when it has no length, so no dot shows before it starts.
     */
    const piece = (from, to) => {
      const [a, b] = [Math.max(0, from) * length, Math.min(1, to) * length];
      if (b - a < 0.05) return "";
      const text = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
      const inside = points.filter((_, i) => far[i] > a && far[i] < b).map(text);
      return `M${[text(place(a)), ...inside, text(place(b))].join("L")}`;
    };
    return { length, points, at, piece };
  }

  /**
   * How far along the line a thing is, when `speedAt(point, share)` says its speed in px a second.
   * `way(since)` gives the share of the way, `speed(since)` the speed there, `seconds` the whole.
   * Keep the speed above zero everywhere: a thing that stops never arrives.
   */
  function pace(line, speedAt, steps = 800) {
    const step = line.length / steps;
    const clock = [0];
    const speeds = [speedAt(line.at(0), 0)];
    for (let i = 1; i <= steps; i += 1) {
      speeds.push(speedAt(line.at(i / steps), i / steps));
      clock.push(clock[i - 1] + (2 * step) / (speeds[i - 1] + speeds[i]));
    }
    const seconds = clock[steps];
    const find = (since) => {
      const s = Math.min(seconds, Math.max(0, since));
      const i = below(clock, s);
      return [i, (s - clock[i]) / (clock[i + 1] - clock[i])];
    };
    const way = (since) => {
      const [i, u] = find(since);
      return (i + u) / steps;
    };
    const speed = (since) => {
      const [i, u] = find(since);
      return speeds[i] + (speeds[i + 1] - speeds[i]) * u;
    };
    return { seconds, way, speed };
  }

  /** The speed of a drawing hand: `fast` on the straight, down to `slow` where the line turns. */
  const careful = (line, fast, slow) => (_p, share) => {
    const near = 14 / line.length;
    const bend = line.at(share + near).turn - line.at(share - near).turn;
    const sharp = Math.min(1, Math.abs(((bend + 540) % 360) - 180) / 70);
    return fast + (slow - fast) * sharp;
  };
  /** The speed of a thing that rolls: `v0` at height `y0`, faster below it. `g` in px/s². */
  const rolling = (g, y0, v0) => (p) =>
    Math.sqrt(Math.max(v0 * v0 * 0.04, v0 * v0 + 2 * g * (p.y - y0)));

  return { measure, pace, careful, rolling };
})();
