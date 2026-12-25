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
  // Two plates, blue and red, printed one after the other, and never quite in register.
  // A plate knows one thing: how much ink. Full ink is flat; less ink is smaller dots.
  const INK = { blue: "#1d3fa8", red: "#ff5a45" };
  const SLIP = { x: 5, y: -4 }; // how far the red plate lies beside the blue one
  const { ctx, W, H, parts, trace, sheet, chance, play } = fvPaint();
  const plates = { blue: sheet(), red: sheet() };

  /** Full ink. */
  const flat = (ink, p) => {
    plates[ink].fillStyle = plates[ink].strokeStyle = INK[ink];
    trace(plates[ink], p);
  };
  /** No ink: the paper shows. */
  const bare = (ink, p) => {
    const c = plates[ink];
    c.globalCompositeOperation = "destination-out";
    trace(c, p);
    c.globalCompositeOperation = "source-over";
  };
  /** Dots inside `path`, on a turned grid; `tone(x, y)` from 0, no ink, to 1, full. */
  const PITCH = 13;
  const dots = (ink, path, tone, box = [0, 0, W, H]) => {
    const c = plates[ink],
      turn = ink === "blue" ? 0.26 : 1.31; // two angles, or the dots make waves
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const far = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[0], box[3]],
      [box[2], box[3]],
    ];
    const us = far.map(([x, y]) => (x * cos + y * sin) / PITCH),
      vs = far.map(([x, y]) => (y * cos - x * sin) / PITCH);
    const all = new Path2D();
    for (let u = Math.floor(Math.min(...us)); u <= Math.max(...us); u++) {
      for (let v = Math.floor(Math.min(...vs)); v <= Math.max(...vs); v++) {
        const x = (u * cos - v * sin) * PITCH,
          y = (u * sin + v * cos) * PITCH;
        if (x < box[0] - PITCH || x > box[2] + PITCH || y < box[1] - PITCH || y > box[3] + PITCH)
          continue;
        const r = PITCH * 0.72 * Math.sqrt(Math.min(1, Math.max(0, tone(x, y))));
        if (r < 1) continue;
        all.moveTo(x + r, y);
        all.arc(x, y, r, 0, 7);
      }
    }
    c.save();
    c.clip(path);
    c.fillStyle = INK[ink];
    c.fill(all);
    c.restore();
  };
  // Ink never covers paper wholly: small bare specks, always in the same place on the paper.
  const SIZE = 512,
    specks = sheet(SIZE, SIZE);
  for (let i = 0; i < 1500; i++) {
    specks.globalAlpha = 0.35 + 0.6 * chance(i, 3);
    specks.beginPath();
    specks.arc(SIZE * chance(i), SIZE * chance(i, 1), 0.5 + 1.5 * chance(i, 2) ** 4, 0, 7);
    specks.fill();
  }
  const bitten = ctx.createPattern(specks.canvas, "repeat");
  const round = (p) => [p.x - p.r, p.y - p.r, p.x + p.r, p.y + p.r];

  play(() => {
    for (const c of Object.values(plates)) c.clearRect(0, 0, W, H);
    const [beam] = parts("beam"),
      [glass] = parts("glass"),
      [ball] = parts("ball"),
      [body] = parts("fish");

    // Blue: the water, from bare paper to full ink.
    const all = new Path2D();
    all.rect(0, 0, W, H);
    dots("blue", all, (_, y) => 0.1 + 0.55 * (y / H));
    const [one, two, three] = [1, 2, 3].map((i) => parts(`deep-${i}`)[0]);
    bare("blue", one);
    dots("blue", one.path, (_, y) => 0.3 + 0.5 * (y / H), [0, H * 0.2, W, H]);
    flat("blue", two);
    flat("blue", three);
    for (const p of parts("snow")) bare("blue", p);
    // Light is where nothing is printed; then a little red, more and more, as it dies.
    if (beam.seen) {
      bare("blue", beam);
      const gone = (x, y) => Math.hypot(x - glass.x, y - glass.y) / 1500;
      dots("blue", beam.path, (x, y) => 1.5 * gone(x, y) ** 1.5);
      flat("blue", three);
    }

    // The fish is in both inks, so it is the darkest thing. Its head, in the light, is only red.
    const names = ["barbel", "fin", "jaw", "fish"];
    for (const name of names) for (const p of parts(name)) bare("blue", p);
    for (const name of names) for (const p of parts(name)) flat("red", p);
    for (const name of ["barbel", "fin", "jaw"]) for (const p of parts(name)) flat("blue", p);
    dots("blue", body.path, (x) => 0.12 + (1.5 * (x - body.x + body.r)) / (2 * body.r), [
      body.x - body.r,
      body.y - 300,
      body.x + body.r,
      body.y + 300,
    ]);
    for (const p of parts("gill")) flat("blue", p);
    for (const name of ["teeth", "eye", "spot", "lure"]) {
      for (const p of parts(name)) {
        bare("blue", p);
        bare("red", p);
      }
    }
    // On bare paper white teeth need a line.
    for (const p of parts("teeth")) {
      plates.blue.strokeStyle = INK.blue;
      plates.blue.lineWidth = 5;
      plates.blue.lineJoin = "round";
      plates.blue.stroke(p.path);
    }
    for (const p of parts("pupil")) flat("blue", p);
    for (const p of parts("lure")) flat("red", p);

    // The ball: red, with its round side in blue dots.
    for (const p of parts("cable")) flat("blue", p);
    for (const p of parts("skid")) {
      flat("blue", p);
      flat("red", p);
    }
    for (const p of [...parts("port"), ball]) {
      bare("blue", p);
      flat("red", p);
    }
    for (const p of parts("port")) dots("blue", p.path, () => 0.5, round(p));
    dots(
      "blue",
      ball.path,
      (x, y) => ((x - ball.x) * 0.6 + (y - ball.y) * 0.8) / ball.r - 0.02,
      round(ball),
    );
    for (const p of parts("hatch")) {
      bare("blue", p);
      bare("red", p);
      dots("red", p.path, () => 0.42, round(p));
      plates.blue.strokeStyle = INK.blue;
      plates.blue.lineWidth = 6;
      plates.blue.stroke(p.path);
    }
    for (const p of parts("bolt")) flat("blue", p);
    for (const p of parts("glass")) {
      bare("red", p);
      bare("blue", p);
    }

    // The press: paper, blue, then red beside it. Multiply is what ink does on ink.
    ctx.fillStyle = "#f4ecd8";
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "multiply";
    [
      ["blue", 0, 0],
      ["red", SLIP.x, SLIP.y],
    ].forEach(([ink, x, y]) => {
      const c = plates[ink];
      c.globalCompositeOperation = "destination-out";
      c.fillStyle = bitten;
      c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = "source-over";
      ctx.drawImage(c.canvas, x, y);
    });
  });
}
