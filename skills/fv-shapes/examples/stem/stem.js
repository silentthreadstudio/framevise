/**
 * fvStem: a stem that grows as one body, and leaves that unfold from it.
 *
 * Use: copy it into the scene's folder, <script src="stem.js"></script> before move.js, then:
 *   const stem = fvStem.body({ x: 400, y: 1600, grown, bend: (s) => s / 60, hook: 150 });
 *   path.setAttribute("d", stem.d);                          // one filled outline, never pieces
 *   const node = stem.at(330);                               // the place 330 px up the stem
 *   const leaf = fvStem.leaf({ ...node, side: 1, long: 260, wide: 80, open });    // open 0 to 1
 *   // leaf.near, leaf.far: its two halves, filled; leaf.rib: a stroke
 * What hangs on the stem reads its place from the stem, on every frame. Works alone.
 */
globalThis.fvStem = (() => {
  const RAD = Math.PI / 180;
  const f = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  const soft = (v) => {
    const u = Math.min(1, Math.max(0, v));
    return u ** 3 * (10 - 15 * u + 6 * u * u);
  };

  /**
   * `grown`: px of stem that exist now. Only the tip is new: a place once made stays at its own
   * distance from the foot and only gets thicker. `bend(s)`: how far it leans at s px, in degrees,
   * 0 is straight up. `hook`: how far the young tip is turned over, in degrees; let it go to 0.
   */
  function body({
    x,
    y,
    grown,
    bend = () => 0,
    hook = 0,
    thick = 34,
    thin = 13,
    ripe = 420,
    crook = 75,
  }) {
    const steps = Math.max(2, Math.ceil(grown / 6));
    const step = grown / steps;
    const turnAt = (s) => bend(s) + hook * Math.exp(-(grown - s) / crook);
    const wideAt = (s) => thin + (thick - thin) * (1 - Math.exp(-(grown - s) / ripe));
    const line = [[x, y]];
    for (let i = 1; i <= steps; i += 1) {
      const a = turnAt((i - 0.5) * step) * RAD;
      const [px, py] = line[i - 1];
      line.push([px + step * Math.sin(a), py - step * Math.cos(a)]);
    }
    const left = [];
    const right = [];
    line.forEach(([px, py], i) => {
      const a = turnAt(i * step) * RAD;
      const w = wideAt(i * step) / 2;
      left.push([px - w * Math.cos(a), py - w * Math.sin(a)]);
      right.push([px + w * Math.cos(a), py + w * Math.sin(a)]);
    });
    const r = (wideAt(grown) / 2).toFixed(2);
    const d = `M${left.map(f).join("L")}A${r} ${r} 0 0 1 ${right.reverse().map(f).join("L")}Z`;
    /** The place `s` px from the foot: x, y, `turn` (0 is up) and how `wide` the stem is there. */
    const at = (s) => {
      const k = Math.min(steps, Math.max(0, s / step));
      const i = Math.min(steps - 1, Math.floor(k));
      const [a, b] = [line[i], line[i + 1]];
      return {
        x: a[0] + (b[0] - a[0]) * (k - i),
        y: a[1] + (b[1] - a[1]) * (k - i),
        turn: turnAt(k * step),
        wide: wideAt(k * step),
      };
    };
    return { d, at };
  }

  /**
   * A leaf, `open` from 0 to 1. It starts as a folded blade that lies along the stem, gets long
   * first, then leans out, and only then its second half turns over to the other side of the rib.
   * `side` 1 is right, -1 left. `lean`: degrees from the stem when open. `droop`: how much more
   * its end hangs.
   */
  function leaf({ x, y, turn, side = 1, long = 220, wide = 70, open = 1, lean = 52, droop = 46 }) {
    const size = long * (0.08 + 0.92 * soft(open / 0.75));
    const half = wide * soft((open + 0.1) / 0.95);
    const over = soft((open - 0.3) / 0.7);
    const n = 26;
    const rib = [[x, y]];
    const across = [];
    for (let i = 0; i <= n; i += 1) {
      const u = i / n;
      const out = lean * soft(open / 0.9) + droop * soft((open - 0.2) / 0.8) * u;
      const a = (turn + side * (5 + out)) * RAD;
      across.push([Math.cos(a), Math.sin(a)]);
      if (i < n) {
        const [px, py] = rib[i];
        rib.push([px + (size / n) * Math.sin(a), py - (size / n) * Math.cos(a)]);
      }
    }
    // The blade begins a little way out: before that there is only the stalk.
    const blade = (u) => (u < 0.1 ? 0 : Math.sin(Math.PI * ((u - 0.1) / 0.9) ** 0.72) ** 0.9);
    const edge = (much) =>
      rib.map(([px, py], i) => {
        const w = half * blade(i / n) * much * side;
        return [px + across[i][0] * w, py + across[i][1] * w];
      });
    const back = [...rib].reverse().map(f).join("L");
    // Below the rib lies the near half; the far half starts folded onto it and turns over.
    const near = `M${edge(1).map(f).join("L")}L${back}Z`;
    const far = `M${edge(0.72 - 1.62 * over)
      .map(f)
      .join("L")}L${back}Z`;
    return { near, far, rib: `M${rib.slice(0, -1).map(f).join("L")}` };
  }

  return { body, leaf };
})();
