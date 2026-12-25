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
  // Everything is one pale stuff, pressed out of a wall. A low light from the upper left draws it:
  // a bright edge towards the light, a soft dark one away from it, and a long shadow on the wall.
  // The only colour belongs to one thing. Here: what is alive gives its own light.
  const ALIVE = "#ff4b2b";
  const { ctx, W, H, parts, trace, sheet, chance, play } = fvPaint();
  const LIGHT = { x: -0.72, y: -0.69 };

  // A large blur is slow, a small one is not: draw it four times smaller, then stretch it.
  const SMALL = 4,
    small = sheet(W / SMALL, H / SMALL);
  const soft = (blur, draw) => {
    small.setTransform(1, 0, 0, 1, 0, 0);
    small.globalCompositeOperation = "source-over";
    small.clearRect(0, 0, W, H);
    small.filter = `blur(${blur / SMALL}px)`;
    small.scale(1 / SMALL, 1 / SMALL);
    draw(small);
    small.filter = "none";
    return small.canvas;
  };
  const moved = (path, x, y) => {
    const p = new Path2D();
    p.addPath(path, new DOMMatrix([1, 0, 0, 1, x, y]));
    return p;
  };
  /** The shadow that a raised thing throws: long, and softer the higher it is. */
  const cast = (path, high, dark = 0.42) => {
    const [x, y] = [-LIGHT.x * high, -LIGHT.y * high];
    ctx.globalAlpha = dark;
    ctx.drawImage(
      soft(0.55 * high, (c) => {
        c.fillStyle = "#33424f";
        for (const u of [0.35, 0.7, 1]) c.fill(moved(path, u * x, u * y));
      }),
      0,
      0,
      W,
      H,
    );
    ctx.globalAlpha = 1;
  };
  /** Its rounded edge: what is not the thing, moved and blurred, falls into it. */
  const rim = (path, thick, colour, side) => {
    const around = new Path2D();
    around.rect(-W, -H, 3 * W, 3 * H);
    around.addPath(moved(path, side * LIGHT.x * thick, side * LIGHT.y * thick));
    const edge = soft(thick, (c) => {
      c.fillStyle = colour;
      c.fill(around, "evenodd");
    });
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(edge, 0, 0, W, H);
    ctx.restore();
  };
  const raise = (p, colour, thick, high = thick) => {
    cast(p.path, high);
    ctx.fillStyle = colour;
    trace(ctx, p);
    rim(p.path, thick, "rgb(74 92 106 / 0.8)", 1);
    rim(p.path, thick * 0.45, "rgb(255 255 255 / 0.95)", -1);
  };
  /** A small thing needs no blur: a drop with a light and a dark side. */
  const bead = (p, colour) => {
    ctx.fillStyle = "rgb(51 66 79 / 0.35)";
    ctx.fill(moved(p.path, 0.5 * p.r, 0.5 * p.r));
    const g = ctx.createRadialGradient(p.x - 0.4 * p.r, p.y - 0.4 * p.r, 0, p.x, p.y, 1.1 * p.r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.5, colour);
    g.addColorStop(1, "#8f9ca5");
    ctx.fillStyle = g;
    ctx.fill(p.path);
  };

  // The wall is cast, so it is a little rough: a fine grain, fixed to it.
  const SIZE = 512,
    rough = sheet(SIZE, SIZE),
    dots = rough.createImageData(SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const v = chance(i) > 0.5 ? 255 : 40;
    dots.data.set([v, v, v, 16 * chance(i, 1)], 4 * i);
  }
  rough.putImageData(dots, 0, 0);
  const cast_ = ctx.createPattern(rough.canvas, "repeat");

  play(() => {
    const [beam] = parts("beam"),
      [glass] = parts("glass"),
      [ball] = parts("ball");
    // The light falls off over the wall.
    const wall = ctx.createLinearGradient(0, 0, 0.5 * W, H);
    wall.addColorStop(0, "#e9edee");
    wall.addColorStop(1, "#b3bdc4");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);
    ["#dbe0e3", "#ccd3d8", "#bac4ca"].forEach((c, i) => {
      const [p] = parts(`deep-${i + 1}`);
      raise(p, c, 15, 40);
    });
    for (const p of parts("snow")) if (p.r > 2) bead(p, "#e4e9eb");
    if (beam.seen) {
      const g = ctx.createRadialGradient(glass.x, glass.y, 0, glass.x, glass.y, 1350);
      g.addColorStop(0, "rgb(255 255 250 / 1)");
      g.addColorStop(0.45, "rgb(255 254 246 / 0.75)");
      g.addColorStop(1, "rgb(255 254 246 / 0)");
      ctx.fillStyle = g;
      ctx.fill(beam.path);
    }

    for (const p of parts("barbel")) {
      for (const [dx, colour, wide] of [
        [7, "rgb(51 66 79 / 0.3)", 1.3],
        [0, "#aab5bc", 1.3],
        [-1.5, "#f4f6f7", 0.6],
      ]) {
        ctx.strokeStyle = colour;
        ctx.lineCap = "round";
        ctx.lineWidth = p.line * wide;
        ctx.stroke(moved(p.path, dx, dx));
      }
    }
    for (const p of parts("fin")) raise(p, "#dfe4e7", 11, 26);
    raise(parts("jaw")[0], "#dde2e5", 14, 26);
    const [low, up] = parts("teeth");
    raise(low, "#ffffff", 4, 7);
    raise(parts("fish")[0], "#e9edef", 30, 58);
    raise(up, "#ffffff", 4, 7);
    for (const p of parts("gill")) {
      for (const [d, colour] of [
        [2.5, "#ffffff"],
        [0, "#7e8d97"],
      ]) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = p.line;
        ctx.lineCap = "round";
        ctx.stroke(moved(p.path, d, d));
      }
    }
    for (const p of parts("eye")) raise(p, "#f6f8f8", 9, 12);
    ctx.fillStyle = "#26323b";
    for (const p of parts("pupil")) trace(ctx, p);

    for (const p of parts("cable")) {
      for (const [dx, colour, wide] of [
        [22, "rgb(51 66 79 / 0.16)", 1.4],
        [0, "#a4b0b8", 1],
        [-2, "#f4f6f7", 0.45],
      ]) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = p.line * wide;
        ctx.stroke(moved(p.path, dx, 0));
      }
    }
    for (const p of parts("skid")) raise(p, "#c9d1d6", 12, 34);
    for (const p of parts("port")) raise(p, "#d3dadd", 12, 26);
    raise(ball, "#e6eaec", 74, 84);
    for (const p of parts("hatch")) raise(p, "#e2e7e9", 14, 16);
    for (const p of parts("bolt")) bead(p, "#d5dce0");
    ctx.fillStyle = beam.seen ? "#ffffff" : "#8f9ca5";
    trace(ctx, glass);

    ctx.fillStyle = ALIVE;
    for (const p of [...parts("spot"), ...parts("lure")]) trace(ctx, p);

    ctx.fillStyle = cast_;
    ctx.fillRect(0, 0, W, H);
  });
}
