// A shape or a word falls into grains and becomes another one, for any second.
// const from = fvGrains.fill(g => { g.font = '800 300px X'; g.fillText('mess', 100, 600); }, 14);    points inside what you draw, one every 14 px
// const f = fvGrains.fly(from, to, { touch: [x, y], speed: 900, seconds: .9, wind: [0, -160] });
// f(t) -> [{ x, y, size, turn, k, i }]   t = seconds since the touch; k 0 = still in the first shape, 1 = arrived. Draw them as you like.
globalThis.fvGrains = (() => {
  const chance = (i, s = 0) => {
    const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const fill = (draw, gap = 14, w = 1080, h = 1350) => {
    const c = Object.assign(document.createElement("canvas"), { width: w, height: h }),
      g = c.getContext("2d", { willReadFrequently: true });
    draw(g);
    const d = g.getImageData(0, 0, w, h).data,
      out = [];
    for (let y = gap / 2, row = 0; y < h; y += gap * 0.87, row++)
      for (let x = gap / 2 + ((row % 2) * gap) / 2; x < w; x += gap)
        if (d[((y | 0) * w + (x | 0)) * 4 + 3] > 120) out.push([x, y]);
    return out;
  };
  // every grain gets a goal; if there are more goals than grains some goals stay empty, if fewer some grains share one
  const fly = (
    from,
    to,
    { touch = from[0], speed = 900, seconds = 0.9, wind = [0, -120], loose = 0.25 } = {},
  ) => {
    const order = (p) =>
        p
          .map((q, i) => [q, i])
          .sort((a, b) => a[0][0] + chance(a[1], 3) * 160 - b[0][0] - chance(b[1], 3) * 160)
          .map((q) => q[0]),
      A = order(from),
      B = order(to);
    const all = A.map((a, i) => ({
      a,
      b: B[Math.floor((i * B.length) / A.length)],
      i,
      start: Math.hypot(a[0] - touch[0], a[1] - touch[1]) / speed + loose * chance(i, 1) ** 2,
      len: seconds * (0.8 + 0.5 * chance(i, 2)),
      size: chance(i, 4) > 0.9 ? 1.7 : 0.75 + 0.5 * chance(i, 5),
    }));
    return (t) =>
      all.map(({ a, b, i, start, len, size }) => {
        const u = Math.min(1, Math.max(0, (t - start) / len)),
          k = u * u * u * (u * (u * 6 - 15) + 10),
          up = Math.sin(Math.PI * u),
          s = 0.5 + chance(i, 6);
        return {
          x: a[0] + (b[0] - a[0]) * k + up * wind[0] * s + up * 40 * (chance(i, 7) - 0.5),
          y: a[1] + (b[1] - a[1]) * k + up * wind[1] * s,
          size,
          turn: k * 6 * (chance(i, 8) - 0.5),
          k,
          i,
        };
      });
  };
  return { fill, fly, chance };
})();
