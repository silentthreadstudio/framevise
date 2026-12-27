// True springs as functions of time, pushes that add up, and the shake of a neighbour. Any second can be asked, in any order.
globalThis.fvSpring = (() => {
  // gives back s(seconds since the push): 0 at the start, 1 at rest. velocity: speed at the start, in whole ways per second
  const spring = ({ mass = 1, stiffness = 170, damping = 26, velocity = 0 } = {}) => {
    const w = Math.sqrt(stiffness / mass),
      z = damping / (2 * Math.sqrt(stiffness * mass));
    return (t) => {
      if (!(t > 0)) return 0;
      if (Math.abs(z - 1) < 1e-4) return 1 - Math.exp(-w * t) * (1 + (w - velocity) * t);
      if (z < 1) {
        const d = w * Math.sqrt(1 - z * z);
        return (
          1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w - velocity) / d) * Math.sin(d * t))
        );
      }
      const q = w * Math.sqrt(z * z - 1),
        a = -z * w + q,
        b = -z * w - q,
        c = (-velocity - b) / (a - b);
      return 1 - c * Math.exp(a * t) - (1 - c) * Math.exp(b * t);
    };
  };
  // start + every push. pushes: [second, how far, spring]
  const sum = (start, pushes, t) => pushes.reduce((x, [at, far, s]) => x + far * s(t - at), start);
  // a short shake that dies: 0 before it, first swing about 1. speed: radians a second; calm: how quickly it dies
  const shake = (t, speed = 26, calm = 7) =>
    t > 0 ? Math.exp(-calm * t) * Math.sin(speed * t) : 0;
  // seconds until the eye sees it as still
  const still = (s, near = 0.01) => {
    let last = 0;
    for (let t = 0; t < 6; t += 1 / 240) if (Math.abs(s(t) - 1) > near) last = t;
    return last;
  };
  return { spring, sum, shake, still };
})();
