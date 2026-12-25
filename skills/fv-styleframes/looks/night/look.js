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
  // Night has few lights, and each one is a thing: a lamp, and the fish's own row. All else is dark.
  // Light is added ("lighter"), so where two lights meet it gets brighter, as in the world.
  const { ctx, W, H, parts, trace, sheet, chance, play } = fvPaint();

  // Soft light, cheap: draw it eight times smaller, blur it there, and stretch it.
  const SMALL = 8;
  const small = sheet(W / SMALL, H / SMALL);
  const soft = (blur, draw) => {
    small.setTransform(1, 0, 0, 1, 0, 0);
    small.clearRect(0, 0, W, H);
    small.filter = `blur(${blur / SMALL}px)`;
    small.scale(1 / SMALL, 1 / SMALL);
    draw(small);
    small.filter = "none";
    ctx.drawImage(small.canvas, 0, 0, W, H);
  };
  /** Light that falls off from (x, y) and is gone at `far`. */
  const fall = (x, y, far, colour, strong = 1) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, far);
    for (const [at, a] of [
      [0, 1],
      [0.12, 0.62],
      [0.3, 0.3],
      [0.55, 0.11],
      [0.8, 0.03],
      [1, 0],
    ]) {
      g.addColorStop(at, `rgb(${colour} / ${a * strong})`);
    }
    return g;
  };
  const glow = (x, y, far, colour, strong) => {
    ctx.fillStyle = fall(x, y, far, colour, strong);
    ctx.fillRect(x - far, y - far, 2 * far, 2 * far);
  };
  // Dark gradients break into steps on a phone. A little noise, new in each frame, hides them.
  const NOISE = 256,
    noise = sheet(NOISE, NOISE),
    grains = noise.createImageData(NOISE, NOISE);
  for (let i = 0; i < NOISE * NOISE; i++) {
    const v = 255 * chance(i);
    grains.data.set([v, v, v, 13], 4 * i);
  }
  noise.putImageData(grains, 0, 0);

  play((t) => {
    const [beam] = parts("beam"),
      [glass] = parts("glass"),
      [ball] = parts("ball");
    const on = beam.seen;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    for (const [at, c] of [
      [0, "#0a2a45"],
      [0.35, "#051527"],
      [0.75, "#020913"],
      [1, "#01040a"],
    ])
      sky.addColorStop(at, c);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    ["#04111f", "#030c17", "#02070f"].forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.globalAlpha = 0.55;
      trace(ctx, parts(`deep-${i + 1}`)[0]);
      ctx.globalAlpha = 1;
    });

    // The beam: a soft edge, a hot core, and an end.
    const cone = new Path2D();
    if (on) cone.addPath(beam.path);
    ctx.globalCompositeOperation = "lighter";
    if (on) {
      soft(16, (c) => {
        c.fillStyle = fall(glass.x, glass.y, 1500, "150 215 225", 1);
        c.fill(cone);
      });
      glow(glass.x, glass.y, 430, "190 225 220", 0.35);
    }
    // Dust is seen only where the lamp finds it.
    for (const p of parts("snow")) {
      const lit = on && ctx.isPointInPath(cone, p.x, p.y);
      ctx.fillStyle = lit ? "rgb(225 245 240 / 0.75)" : "rgb(120 160 185 / 0.16)";
      trace(ctx, p);
    }
    ctx.globalCompositeOperation = "source-over";

    // The fish: a black shape that covers the light. Then, inside the beam, its lit skin.
    const names = ["barbel", "fin", "jaw", "fish"];
    ctx.fillStyle = ctx.strokeStyle = "#010409";
    for (const name of names) for (const p of parts(name)) trace(ctx, p);
    const [body] = parts("fish");
    if (on) {
      ctx.save();
      ctx.clip(cone);
      const lamp = fall(glass.x, glass.y, 1500, "215 235 220", 1);
      ctx.fillStyle = ctx.strokeStyle = lamp;
      for (const name of names) for (const p of parts(name)) trace(ctx, p);
      // It is round: light above, dark below.
      ctx.clip(body.path);
      const round = ctx.createLinearGradient(body.x - 60, body.y - 60, body.x - 30, body.y + 90);
      round.addColorStop(0, "rgb(1 5 12 / 0)");
      round.addColorStop(0.45, "rgb(1 5 12 / 0.3)");
      round.addColorStop(1, "rgb(1 5 12 / 0.96)");
      ctx.fillStyle = round;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    ctx.strokeStyle = "rgb(1 4 9 / 0.7)";
    for (const p of parts("gill")) trace(ctx, p);
    const inBeam = (p) => on && ctx.isPointInPath(cone, p.x, p.y);
    ctx.fillStyle = "#cfe0da";
    if (on) for (const p of parts("teeth")) trace(ctx, p);
    for (const p of parts("eye")) {
      ctx.fillStyle = inBeam(p) ? "#e9f3ea" : "#0d2233";
      trace(ctx, p);
    }
    ctx.fillStyle = "#010409";
    for (const p of parts("pupil")) trace(ctx, p);

    // The ball is lit by nothing but the spill of its own lamp, and a last blue from far above.
    ctx.strokeStyle = "#02060d";
    for (const p of parts("cable")) trace(ctx, p);
    ctx.fillStyle = "#02060d";
    for (const name of ["skid", "port"]) for (const p of parts(name)) trace(ctx, p);
    const steel = ctx.createRadialGradient(
      ball.x - 0.2 * ball.r,
      ball.y - 0.95 * ball.r,
      0,
      ball.x,
      ball.y,
      1.25 * ball.r,
    );
    steel.addColorStop(0, "#3d7ba0");
    steel.addColorStop(0.45, "#143450");
    steel.addColorStop(0.95, "#040c16");
    ctx.fillStyle = steel;
    trace(ctx, ball);
    ctx.save();
    ctx.clip(ball.path);
    ctx.globalCompositeOperation = "lighter";
    if (on) glow(glass.x, glass.y, 1.15 * ball.r, "255 214 150", 0.55);
    ctx.restore();
    for (const p of parts("hatch")) {
      ctx.fillStyle = "rgb(1 5 12 / 0.45)";
      trace(ctx, p);
      ctx.strokeStyle = "rgb(120 170 195 / 0.28)";
      ctx.lineWidth = 3;
      ctx.stroke(p.path);
    }
    ctx.fillStyle = "rgb(140 185 205 / 0.4)";
    for (const p of parts("bolt")) trace(ctx, p);
    if (on) {
      ctx.fillStyle = "#fffdf0";
      trace(ctx, glass);
      ctx.globalCompositeOperation = "lighter";
      glow(glass.x, glass.y, 150, "255 240 205", 0.8);
    }

    // Its own lights. Small, blue, and the brightest colour in the film.
    ctx.globalCompositeOperation = "lighter";
    for (const p of parts("spot")) glow(p.x, p.y, 7 * p.r, "70 170 255", 0.75);
    for (const p of parts("lure")) glow(p.x, p.y, 7 * p.r, "255 90 80", 0.8);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#d8f2ff";
    for (const p of parts("spot")) trace(ctx, p);
    ctx.fillStyle = "#ffd9cf";
    for (const p of parts("lure")) trace(ctx, p);

    const n = Math.round(30 * t);
    const film = ctx.createPattern(noise.canvas, "repeat");
    film.setTransform(new DOMMatrix([1, 0, 0, 1, (n * 97) % NOISE, (n * 61) % NOISE]));
    ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = film;
    ctx.fillRect(0, 0, W, H);
  });
}
