/**
 * fvPaint: a canvas under the drawing that paints what move.js has drawn, part by part.
 * It stands at the top of every look.js of `looks/`, because a page loads no other script of a look.
 *
 * look.css hides the plain shapes; the words stay and lie on top. In look.js:
 *   const { ctx, W, H, parts, trace, sheet, chance, play } = fvPaint();
 *   play((t) => { for (const p of parts("ball")) { ctx.fillStyle = "#c33"; trace(ctx, p); } });
 * A part knows how it stands now, in the frame's pixels: `path`; `line`, its width if it is a line;
 * `x`, `y`, its middle; `r`, half its width; `top`, its upper edge; `home`, the zero of its group, to which its texture is
 * fixed; `k`, its size; `turn`, its angle; `seen`, its opacity; `node`, what move.js made.
 */
globalThis.fvPaint = () => {
  const stage = document.getElementById("s");
  const { width: W, height: H } = stage.viewBox.baseVal;
  /** Another canvas, to build a thing on before it is laid down. */
  const sheet = (w = W, h = H) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas.getContext("2d");
  };
  const ctx = sheet();
  ctx.canvas.style.cssText = "position: absolute; left: 0; top: 0";
  stage.before(ctx.canvas);
  /** An irregular number from 0 to 1 for thing `i`, the same in every frame. */
  const chance = (i, k = 0) => {
    let n = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
    n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
  };
  const outline = (node) => {
    const v = (name) => Number(node.getAttribute(name) ?? 0);
    const path = new Path2D(node.tagName === "path" ? (node.getAttribute("d") ?? "") : undefined);
    if (node.tagName === "circle") path.arc(v("cx"), v("cy"), v("r"), 0, 7);
    if (node.tagName === "ellipse") path.ellipse(v("cx"), v("cy"), v("rx"), v("ry"), 0, 0, 7);
    if (node.tagName === "rect") path.roundRect(v("x"), v("y"), v("width"), v("height"), v("rx"));
    return path;
  };
  /** What only cuts another thing out is not a part. */
  const drawn = (node) => !node.closest("clipPath, mask, defs");
  /** Every shape with this name, back to front, as it stands at this moment. */
  const parts = (name) =>
    [...stage.querySelectorAll(`.${name}`)].filter(drawn).map((node) => {
      const m = node.getCTM(),
        path = new Path2D(),
        k = Math.hypot(m.a, m.b);
      path.addPath(outline(node), m);
      const box = node.getBBox();
      const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
      let seen = 1;
      for (let n = node; n !== stage; n = n.parentNode) seen *= n.getAttribute("opacity") ?? 1;
      return {
        node,
        path,
        line: (node.getAttribute("stroke-width") ?? 0) * k,
        x: m.a * cx + m.c * cy + m.e,
        y: m.b * cx + m.d * cy + m.f,
        r: (box.width * k) / 2,
        top: m.b * cx + m.d * box.y + m.f,
        home: { x: m.e, y: m.f },
        k,
        turn: Math.atan2(m.b, m.a),
        seen,
      };
    });
  /** Fills a part, or draws it when it is a line, in the colour that is set. */
  const trace = (c, { path, line }) => {
    if (!line) return c.fill(path);
    c.lineWidth = line;
    c.lineCap = c.lineJoin = "round";
    c.stroke(path);
  };
  const play = (draw) => {
    const paint = (t) => {
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      draw(t);
      ctx.restore();
    };
    window.addEventListener("hf-seek", (e) => paint(e.detail.time));
    paint(0);
  };
  return { ctx, W, H, parts, trace, sheet, chance, play };
};

{
  // The light comes from the upper left: every shade in the picture lies on the lower right.
  const LIGHT = { x: -0.6, y: -0.8 };
  const { ctx, W, H, parts, trace, sheet, chance, play } = fvPaint();

  // One field of grains, cut at sixteen heights: more shade is more grains, never a grey.
  const SIZE = 512,
    STEPS = 16,
    tiles = {};
  const grains = (colour, step) => {
    tiles[colour] ??= Array.from({ length: STEPS }, (_, s) => {
      const c = sheet(SIZE, SIZE);
      c.fillStyle = colour;
      c.fillRect(0, 0, SIZE, SIZE);
      const cut = c.getImageData(0, 0, SIZE, SIZE);
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (chance(i) > 0.97 * ((s + 1) / STEPS) ** 1.6) cut.data[4 * i + 3] = 0;
      }
      c.putImageData(cut, 0, 0);
      return ctx.createPattern(c.canvas, "repeat");
    });
    return tiles[colour][step];
  };
  /** Shade inside `path`, none at `from`, full at `to`. The grains move with the thing at `at`. */
  const shade = (path, colour, from, to, at = { x: 0, y: 0 }) => {
    const dx = to[0] - from[0],
      dy = to[1] - from[1],
      far = 4000 / Math.hypot(dx, dy);
    ctx.save();
    ctx.clip(path);
    for (let s = 0; s < STEPS; s++) {
      const a = s / STEPS,
        b = s === STEPS - 1 ? far : (s + 1) / STEPS;
      const tile = grains(colour, s);
      tile.setTransform(new DOMMatrix([1, 0, 0, 1, Math.round(at.x), Math.round(at.y)]));
      ctx.fillStyle = tile;
      ctx.beginPath();
      for (const [u, v] of [
        [a, -far],
        [b, -far],
        [b, far],
        [a, far],
      ]) {
        ctx.lineTo(from[0] + dx * u - dy * v, from[1] + dy * u + dx * v);
      }
      ctx.fill();
    }
    ctx.restore();
  };
  /** Flat colour, then shade across the thing: `reach` is how much of it is in shade. */
  const solid = (p, colour, dark, size, reach = 1) => {
    ctx.fillStyle = ctx.strokeStyle = colour;
    trace(ctx, p);
    if (!dark) return;
    const [x, y] = [LIGHT.x * size, LIGHT.y * size];
    shade(
      p.path,
      dark,
      [p.x + x * (1 - 1.2 * reach), p.y + y * (1 - 1.2 * reach)],
      [p.x - x, p.y - y],
      p.home,
    );
  };

  play(() => {
    const box = new Path2D();
    box.rect(0, 0, W, H);
    ctx.fillStyle = "#2f8f97";
    ctx.fill(box);
    shade(box, "#1c6f80", [0, 0], [0, H * 0.5]);
    // Each layer of water starts light at its edge, and sinks into the dark.
    const water = [
      ["#1f6f82", "#134f69"],
      ["#154f69", "#0d3450"],
      ["#0f3550", "#081c35"],
    ];
    water.forEach(([colour, dark], i) => {
      const [p] = parts(`deep-${i + 1}`);
      ctx.fillStyle = colour;
      ctx.fill(p.path);
      shade(p.path, dark, [0, p.top], [0, p.top + H * 0.32]);
    });
    ctx.fillStyle = "#7fc4bd";
    for (const p of parts("snow")) trace(ctx, p);

    const [beam] = parts("beam"),
      [glass] = parts("glass"),
      [ball] = parts("ball");
    const light = new Path2D();
    if (beam.seen) light.addPath(beam.path);
    // Grains of light, fewer and fewer: the water uses it up. A beam must end in nothing.
    const reach = (d) => [glass.x + d * Math.cos(glass.turn), glass.y + d * Math.sin(glass.turn)];
    shade(light, "#ffe08a", reach(1250), reach(60));

    // The fish twice: dark in the dark, and in its true colour where the lamp falls on it.
    const fish = (skin, dark, fin, tooth) => {
      for (const p of parts("barbel")) solid(p, fin);
      for (const p of parts("fin")) solid(p, fin);
      for (const p of parts("jaw")) solid(p, skin);
      const [low, up] = parts("teeth");
      solid(low, tooth);
      const [body] = parts("fish");
      ctx.fillStyle = skin;
      ctx.fill(body.path);
      shade(body.path, dark, [body.x - 40, body.y - 30], [body.x - 10, body.y + 70], body.home);
      solid(up, tooth);
      for (const p of parts("gill")) solid(p, dark);
    };
    fish("#1a1f4a", "#0b1030", "#141840", "#7f93b8");
    ctx.save();
    ctx.clip(light);
    fish("#e8506a", "#8f1f4f", "#b52c58", "#fff3cf");
    ctx.restore();
    for (const p of parts("eye")) solid(p, "#fff3cf");
    for (const p of parts("pupil")) solid(p, "#0b1030");
    for (const p of [...parts("spot"), ...parts("lure")]) solid(p, "#9ff5e0");

    for (const p of parts("cable")) solid(p, "#0b2238");
    for (const p of parts("skid")) solid(p, "#0b2238");
    for (const p of parts("port")) solid(p, "#d9892b", "#8a4315", 60 * p.k);
    solid(ball, "#f6b63c", "#c9571f", ball.r, 0.75);
    for (const p of parts("hatch")) solid(p, "#e08a2c", "#9c3f18", p.r, 0.9);
    for (const p of parts("bolt")) solid(p, "#ffe7a6");
    for (const p of parts("glass")) solid(p, beam.seen ? "#fffbe6" : "#0b2238");
  });
}
