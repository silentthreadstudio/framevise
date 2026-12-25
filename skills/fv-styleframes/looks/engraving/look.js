/**
 * fvPaint: a canvas under the drawing that paints what move.js has drawn, part by part.
 * It stands at the top of every look.js of `looks/`, because a page loads no other script of a look.
 *
 * look.css hides the plain shapes; the words stay and lie on top. In look.js:
 *   const { ctx, W, H, parts, trace, chance, play } = fvPaint();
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
  // An engraver has one ink and one tool: a line that gets thicker in the shade.
  // Each thing has its own direction of line, which follows its form. That tells them apart.
  const INK = "#1f2a35",
    PAPER = "#f2e8d3";
  const { ctx, W, H, parts, trace, chance, play } = fvPaint();

  /**
   * One line of changing thickness. `at(u)` gives its places for u from 0 to 1, `tone(x, y)` how
   * dark it is there, 0 to 1. Nothing is drawn where the tone is 0: there the paper is the light.
   */
  const cut = (all, at, n, gap, tone, i) => {
    const up = [],
      down = [];
    const end = () => {
      if (up.length > 1) {
        all.moveTo(...up[0]);
        for (const [x, y] of up) all.lineTo(x, y);
        for (const [x, y] of down.reverse()) all.lineTo(x, y);
        all.closePath();
      }
      up.length = down.length = 0;
    };
    let [px, py] = at(-1 / n);
    for (let s = 0; s <= n; s++) {
      const [x, y] = at(s / n);
      const long = Math.hypot(x - px, y - py) || 1;
      const dark = tone(x, y);
      // Full ink closes up: words can stand on it with no line behind them.
      const thick =
        dark > 1.05
          ? 0.6 * gap
          : 0.52 * gap * Math.min(1, dark) * (0.93 + 0.14 * chance(i, s >> 2));
      if (thick < 0.28) end();
      else {
        const [nx, ny] = [(-(y - py) / long) * thick, ((x - px) / long) * thick];
        up.push([x + nx, y + ny]);
        down.push([x - nx, y - ny]);
      }
      [px, py] = [x, y];
    }
    end();
  };
  /** Lines inside `path`: `row(i)` gives line i as a function of u, for i from 0 to `rows`. */
  const engrave = (path, rows, row, gap, tone, n = 90, colour = INK) => {
    const all = new Path2D();
    for (let i = 0; i < rows; i++) cut(all, row(i), n, gap, tone, i);
    ctx.save();
    ctx.clip(path);
    ctx.fillStyle = colour;
    ctx.fill(all);
    ctx.restore();
  };
  const clear = (p) => {
    ctx.fillStyle = ctx.strokeStyle = PAPER;
    trace(ctx, p);
  };
  const edge = (p, width = 4) => {
    ctx.strokeStyle = INK;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.stroke(p.path);
  };
  /** A round thing: lines like the rings of a globe, seen a little from above. */
  const globe = (p, gap, sun, dark = 1) => {
    const rows = Math.round((2 * p.r) / gap);
    const tilt = 0.42; // the rings under the lower pole are behind it, so they stop there
    engrave(
      p.path,
      Math.round(rows * (1 - tilt / Math.PI)),
      (i) => (u) => {
        const lat = ((i + 0.5) / rows - 0.5) * Math.PI,
          lon = (u - 0.5) * Math.PI;
        const c = Math.cos(lat);
        return [
          p.x + p.r * c * Math.sin(lon),
          p.y + p.r * (Math.sin(lat) * Math.cos(tilt) + c * Math.cos(lon) * Math.sin(tilt)),
        ];
      },
      gap,
      (x, y) => {
        const [dx, dy] = [(x - p.x) / p.r, (y - p.y) / p.r];
        const dz = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
        return dark * (0.95 - 1.05 * Math.max(0, dx * sun[0] + dy * sun[1] + dz * sun[2]) + 0.1);
      },
    );
  };

  play((t) => {
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    const [beam] = parts("beam"),
      [glass] = parts("glass"),
      [ball] = parts("ball"),
      [body] = parts("fish");

    // Water: level lines, thicker with every layer, until all is ink. Large thin lines all over a
    // frame flicker on a phone, so most of it is either nearly paper or nearly black.
    const GAP = 10;
    const water = (path, tone, top = 0) =>
      engrave(
        path,
        (H - top) / GAP + 8,
        (i) => (u) => [W * u, top + GAP * (i - 4) + 7 * Math.sin(5 * u + 0.04 * i + 0.5 * t)],
        GAP,
        tone,
        110,
      );
    const all = new Path2D();
    all.rect(0, 0, W, H);
    water(all, (_, y) => 0.12 + (0.5 * y) / H);
    [
      [0.42, 0.62],
      [0.78, 1.5],
      [1.2, 1.2],
    ].forEach(([from, to], i) => {
      const [p] = parts(`deep-${i + 1}`);
      clear(p);
      water(p.path, (_, y) => from + ((to - from) * (y - p.top)) / (0.24 * H), p.top - 60);
      edge(p, 4);
    });
    for (const p of parts("snow")) clear(p);
    // The lamp takes the ink away. The farther from it, the more lines come back.
    if (beam.seen) {
      clear(beam);
      water(beam.path, (x, y) => (1.7 * Math.hypot(x - glass.x, y - glass.y)) / 1500 - 0.35);
    }

    // The fish: rings around its body, thick below and on the far side.
    for (const p of parts("barbel")) {
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = p.line + 8;
      ctx.stroke(p.path);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.stroke(p.path);
    }
    for (const p of parts("fin")) {
      clear(p);
      engrave(
        p.path,
        60,
        (i) => (u) => [p.x - p.r * 1.6 + 8 * i + 90 * u, p.y + 200 * (u - 0.5) * 2],
        8,
        () => 0.72,
        20,
      );
      edge(p);
    }
    const [low, up] = parts("teeth");
    const skin = (p, slope, base) => {
      clear(p);
      const rows = Math.round((2.2 * p.r) / 8);
      engrave(
        p.path,
        rows,
        (i) => (u) => {
          const x = p.x - 1.1 * p.r + 8 * i;
          const mid = p.y - slope * (x - p.x);
          const v = 2 * u - 1;
          return [x + 26 * (1 - v * v), mid + 105 * v];
        },
        8,
        (x, y) => {
          const v = (y - (p.y - slope * (x - p.x))) / 75;
          return base + 0.42 * v + 0.5 * v * v * Math.sign(v) + 0.32 * ((x - p.x) / p.r);
        },
        26,
      );
      edge(p, 5);
    };
    skin(parts("jaw")[0], -0.1, 0.62);
    clear(low);
    edge(low, 3);
    skin(body, 0.26, 0.5);
    clear(up);
    edge(up, 3);
    for (const p of parts("gill")) edge(p, 5);
    for (const p of [...parts("eye"), ...parts("spot"), ...parts("lure")]) {
      clear(p);
      edge(p, 3.5);
    }
    ctx.fillStyle = INK;
    for (const p of parts("pupil")) trace(ctx, p);

    for (const p of parts("cable")) {
      clear({ ...p, line: 18 });
      ctx.strokeStyle = INK;
      ctx.lineWidth = 12;
      ctx.setLineDash([5, 4]);
      ctx.stroke(p.path);
      ctx.setLineDash([]);
    }
    for (const p of [...parts("skid"), ...parts("port")]) {
      clear(p);
      engrave(
        p.path,
        60,
        (i) => (u) => [p.x - 200 + 400 * u, p.y - 180 + 6 * i],
        6,
        () => 0.86,
        2,
      );
      edge(p);
    }
    clear(ball);
    globe(ball, 9, [-0.55, -0.62, 0.56]);
    edge(ball, 6);
    for (const p of parts("hatch")) {
      clear(p);
      globe(p, 7, [-0.5, -0.6, 0.62], 0.8);
      edge(p, 5);
    }
    for (const p of parts("bolt")) {
      clear(p);
      edge(p, 4);
    }
    clear(glass);
    edge(glass, 4);
  });
}
