/**
 * fvMotion: time in, movement out. The one shared motion file of a film.
 *
 * Use: copy it into the scene's folder and load it before move.js:
 *   <script src="motion.js"></script>
 * then in move.js:  const { travel, spring } = fvMotion;
 * Every function is plain arithmetic on the time you give it. Nothing is remembered between two
 * calls, so any frame can be drawn alone and in any order. Times are seconds.
 */
globalThis.fvMotion = (() => {
  const TURN = Math.PI * 2;
  const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
  const mix = (a, b, u) => a + (b - a) * u;

  /** 0 before `from`, 1 after `to`, even in between. Only for things that run evenly. */
  const span = (t, from, to) => clamp((t - from) / (to - from));
  /** Fast, then slowing into place. For what comes in. */
  const arrive = (t, from, to) => 1 - (1 - span(t, from, to)) ** 3;
  /** Slow, then gone. For what goes out. */
  const leave = (t, from, to) => span(t, from, to) ** 3;
  /** Soft at both ends, flat in speed and in force. For what goes from place to place. */
  const travel = (t, from, to) => {
    const u = span(t, from, to);
    return u ** 3 * (10 - 15 * u + 6 * u * u);
  };
  /** Constant pull: what falls. Reaches 1 at full speed, so something must stop it. */
  const fall = (t, from, to) => span(t, from, to) ** 2;

  /**
   * From one place and speed to another place and speed, with no jump in either. The tool for a
   * join: give the speed the old scene ends with and the one the new scene starts with.
   * `a` and `b` are [time, place, speed in px a second].
   */
  const glide = (t, a, b) => {
    const long = b[0] - a[0];
    const u = (t - a[0]) / long;
    if (u <= 0) return a[1] + a[2] * (t - a[0]);
    if (u >= 1) return b[1] + b[2] * (t - b[0]);
    const v = 1 - u;
    return (
      v * v * (1 + 2 * u) * a[1] +
      u * u * (3 - 2 * u) * b[1] +
      long * (u * v * v * a[2] - u * u * v * b[2])
    );
  };

  /**
   * 0 to 1, past it, and home. `since` is seconds since it was let go, `hz` how quick (heavy is
   * slow), `damping` from 0 (rings on) through 1 (home soonest, never past it) to more (creeps in).
   */
  const spring = (since, hz = 2.4, damping = 0.55) => {
    if (since <= 0) return 0;
    const w = TURN * hz;
    const loss = damping * w;
    const turning = w * Math.sqrt(Math.abs(1 - damping * damping));
    if (turning < 1e-4 * w) return 1 - Math.exp(-w * since) * (1 + w * since);
    if (damping > 1) {
      const slow = loss - turning;
      const quick = loss + turning;
      const left = quick * Math.exp(-slow * since) - slow * Math.exp(-quick * since);
      return 1 - left / (quick - slow);
    }
    const swing = Math.cos(turning * since) + (loss / turning) * Math.sin(turning * since);
    return 1 - Math.exp(-loss * since) * swing;
  };

  /** 0, a shiver that dies, 0. What a hit leaves behind. `loss`: how fast it dies, per second. */
  const ring = (since, hz = 3, loss = 6) =>
    since <= 0 ? 0 : Math.exp(-loss * since) * Math.sin(TURN * hz * since);

  /** [wide, high] of a soft thing pressed by `amount`, its area kept. Below 0 it stretches. */
  const squash = (amount) => [1 / (1 - amount), 1 - amount];

  /**
   * Part `i` of `n` gets its own share of one move `u` (0 to 1): the first starts at once, the
   * last ends at the end. `lag` is how much of the move is spent on waiting for a turn.
   */
  const inTurn = (u, i, n, lag = 0.4) => clamp((u - (n < 2 ? 0 : (lag * i) / (n - 1))) / (1 - lag));

  /** An irregular number from 0 to 1 for part `i`, the same on every frame. `k` picks another. */
  const chance = (i, k = 0) => {
    let n = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
    n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
  };

  return {
    clamp,
    mix,
    span,
    arrive,
    leave,
    travel,
    fall,
    glide,
    spring,
    ring,
    squash,
    inTurn,
    chance,
  };
})();
