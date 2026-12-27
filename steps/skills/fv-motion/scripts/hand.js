// A hand as a function of time: a fast throw that falls short, a second small aim, a last touch.
globalThis.fvHand = (() => {
  const erf = (x) => {
    const s = Math.sign(x),
      a = Math.abs(x),
      k = 1 / (1 + 0.3275911 * a);
    return (
      s *
      (1 -
        ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k +
          0.254829592) *
          k *
          Math.exp(-a * a))
    );
  };
  // part of a stroke that is done: quick up, slow down, as in real aimed movement
  const stroke = (t, middle, wide) =>
    t <= 0 ? 0 : 0.5 * (1 + erf(Math.log(t / middle) / (wide * Math.SQRT2)));
  // [start, middle, width, share of the way, how far this landing misses sideways]
  const REACH = [
    [0, 0.16, 0.42, 0.76, 0.045],
    [0.31, 0.14, 0.36, 0.21, 0.006],
    [0.68, 0.07, 0.35, 0.03, 0],
  ];
  const CARRY = [
    [0.04, 0.25, 0.44, 0.86, 0.03],
    [0.5, 0.13, 0.4, 0.12, -0.004],
    [0.8, 0.07, 0.35, 0.02, 0],
  ];
  const PULL = [
    [0.07, 0.24, 0.5, 0.52, 0.01],
    [0.4, 0.2, 0.42, 0.36, -0.012],
    [0.68, 0.12, 0.36, 0.12, 0],
  ];
  const make =
    (parts) =>
    (t, from, to, { seconds = 1, bow = 1 } = {}) => {
      const dx = to[0] - from[0],
        dy = to[1] - from[1];
      let x = from[0],
        y = from[1],
        off = 0;
      for (const [start, middle, wide, share, miss] of parts) {
        const k = stroke(t / seconds - start, middle, wide),
          side = (miss * bow - off) * k;
        x += dx * share * k - dy * side;
        y += dy * share * k + dx * side;
        off = miss * bow;
      }
      return [x, y];
    };
  return { reach: make(REACH), carry: make(CARRY), pull: make(PULL) };
})();
