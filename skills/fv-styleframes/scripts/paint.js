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
