/**
 * fvKeys: a clock that waits, poses that you set by hand, and parts that arrive late.
 *
 * Use: copy it into the scene's folder and load it after motion.js. In move.js:
 *   const { curve, poses, follow, seconds } = fvKeys;
 * Each of the first three takes its numbers once and gives back a function of time. Nothing is
 * remembered between two calls, so any frame can be drawn alone and in any order.
 */
globalThis.fvKeys = (() => {
  /**
   * A smooth way through [second, value] keys, in order of time. It passes a key on the way
   * without stopping, stops where the values turn round, and never goes past a key or back by
   * itself. Two keys close in value and far apart in time are a rest. It starts and ends at rest.
   */
  const curve = (keys) => {
    const last = keys.length - 1;
    const rise = keys.slice(1).map(([t, v], i) => (v - keys[i][1]) / (t - keys[i][0]));
    const slope = keys.map((_, i) => {
      if (i === 0 || i === last || rise[i - 1] * rise[i] <= 0) return 0;
      const most = 3 * Math.min(Math.abs(rise[i - 1]), Math.abs(rise[i]));
      return Math.sign(rise[i]) * Math.min(most, Math.abs(rise[i - 1] + rise[i]) / 2);
    });
    return (t) => {
      if (t <= keys[0][0]) return keys[0][1];
      if (t >= keys[last][0]) return keys[last][1];
      const i = keys.findIndex(([at]) => at > t) - 1;
      const long = keys[i + 1][0] - keys[i][0];
      const u = (t - keys[i][0]) / long;
      const v = 1 - u;
      return (
        v * v * (1 + 2 * u) * keys[i][1] +
        u * u * (3 - 2 * u) * keys[i + 1][1] +
        long * (u * v * v * slope[i] - u * u * v * slope[i + 1])
      );
    };
  };

  /**
   * Whole poses: [second, { part: number, … }]. A pose may leave a part out: it is on its way.
   *   const at = poses([[0, { stem: 0, head: 0 }], [1, { stem: 20, head: 34 }]]);
   *   at(t, "stem");  at(t - 0.08, "head");      // the same keys, read a little later
   */
  const poses = (keys) => {
    const parts = {};
    for (const [t, pose] of keys) {
      for (const part in pose) {
        parts[part] ??= [];
        parts[part].push([t, pose[part]]);
      }
    }
    for (const part in parts) parts[part] = curve(parts[part]);
    return (t, part) => parts[part](t);
  };

  /**
   * What hangs on a moving goal by a spring: it leaves late, goes past and settles. `goal` is a
   * function of time, `w` the speed in radians a second, `z` the damping ratio: 1 never goes past,
   * more creeps in. A true spring of mass 1, stiffness w * w and damping 2 * z * w, asked as an
   * average of where the goal was, so it needs no frame before this one.
   */
  const follow = (goal, w, z) => {
    const STEP = 1 / 240;
    const turn = w * Math.sqrt(Math.abs(1 - z * z));
    const slow = z > 1 ? z * w - turn : z * w; // what dies last says how far back to look
    const long = Math.min(2400, Math.ceil(6 / slow / STEP));
    const weight = Array.from({ length: long }, (_, k) => {
      const s = (k + 0.5) * STEP;
      if (turn < 1e-4 * w) return s * Math.exp(-w * s);
      if (z > 1) return Math.exp(-slow * s) * (1 - Math.exp(-2 * turn * s));
      return Math.exp(-z * w * s) * Math.sin(turn * s);
    });
    const all = weight.reduce((a, b) => a + b, 0);
    return (t) => weight.reduce((sum, much, k) => sum + much * goal(t - (k + 0.5) * STEP), 0) / all;
  };

  /** Seconds that a line must stay: 0.5 to find it, and 0.3 for each word. Never under 1. */
  const seconds = (line) => Math.max(1, 0.5 + 0.3 * line.trim().split(/\s+/).length);

  return { curve, poses, follow, seconds };
})();
