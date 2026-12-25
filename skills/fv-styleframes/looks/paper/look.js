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
  // Paper has a thickness: a pale cut edge towards the lamp, and a shadow away from it.
  // The lamp stands at the upper left. The higher a sheet lies, the farther and softer its shadow.
  const LAMP = { x: 0.55, y: 0.83 };
  const { ctx, W, H, parts, sheet, chance, play } = fvPaint();

  // Fibres and flecks, once. They belong to the sheet, so they move with it.
  const SIZE = 512;
  const fibre = (() => {
    const c = sheet(SIZE, SIZE);
    for (let i = 0; i < 9000; i++) {
      const [x, y, a] = [SIZE * chance(i), SIZE * chance(i, 1), 6.283 * chance(i, 2)];
      const long = 2 + 26 * chance(i, 3) ** 5;
      c.strokeStyle = i % 2 ? "rgb(255 255 255 / 0.1)" : "rgb(20 10 30 / 0.07)";
      c.lineWidth = 0.5 + 1.1 * chance(i, 4);
      c.beginPath();
      // Drawn again on the other side of the tile, so that it has no seam.
      for (const dx of [0, -SIZE]) {
        for (const dy of [0, -SIZE]) {
          c.moveTo(x + dx, y + dy);
          c.lineTo(x + dx + long * Math.cos(a), y + dy + long * Math.sin(a));
        }
      }
      c.stroke();
    }
    return ctx.createPattern(c.canvas, "repeat");
  })();

  /** The points of a shape that is drawn with straight lines, in its own units. A curve has none. */
  const points = (node) => {
    const v = (name) => Number(node.getAttribute(name) ?? 0);
    if (node.tagName === "rect") {
      const [x, y, r, b] = [v("x"), v("y"), v("x") + v("width"), v("y") + v("height")];
      const c = 0.6 * Math.min(v("rx"), v("width") / 2, v("height") / 2); // a round corner: one snip
      const all = [
        [x + c, y],
        [r - c, y],
        [r, y + c],
        [r, b - c],
        [r - c, b],
        [x + c, b],
        [x, b - c],
        [x, y + c],
      ];
      return c
        ? all
        : [
            [x, y],
            [r, y],
            [r, b],
            [x, b],
          ];
    }
    const d = node.getAttribute("d") ?? "";
    if (!/^M[^a-zMCSQTA]+Z?$/.test(d)) return [];
    const all = [];
    for (const [, how, rest] of d.matchAll(/([MLHV])([^MLHVZ]*)/g)) {
      const n = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
      const [x, y] = all.at(-1) ?? [0, 0];
      if (how === "H") for (const to of n) all.push([to, y]);
      else if (how === "V") for (const to of n) all.push([x, to]);
      else for (let k = 0; k < n.length; k += 2) all.push([n[k], n[k + 1]]);
    }
    return all.filter(
      ([x, y], k) => k === 0 || Math.hypot(x - all[k - 1][0], y - all[k - 1][1]) > 0.01,
    );
  };
  /**
   * Scissors make short straight cuts, never a perfect curve. A sharp corner stays; between two of
   * them there is a cut every `step`, at a fixed place: a bar that grows gets new cuts at its end,
   * and keeps the old ones. A curve has a fixed number, `cuts`. So move a thing by its transform,
   * or its cuts crawl over it.
   */
  const cut = (node, { step = 40, cuts = 24, slip = 1.7 } = {}) => {
    const m = node.getCTM(),
      path = new Path2D(),
      all = points(node);
    let begun = false;
    const snip = (x, y, seed, off = slip) => {
      const to = [
        m.a * x + m.c * y + m.e + off * (2 * chance(seed, 7) - 1),
        m.b * x + m.d * y + m.f + off * (2 * chance(seed, 8) - 1),
      ];
      if (begun) path.lineTo(...to);
      else path.moveTo(...to);
      begun = true;
    };
    const way = (k) => {
      const [a, b] = [all[k % all.length], all[(k + 1) % all.length]];
      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    };
    const sharp = all
      .map((_, k) => k)
      .filter((k) => Math.cos(way(k + all.length - 1) - way(k)) < 0.85);
    if (sharp.length < 2) {
      const long = node.getTotalLength();
      for (let k = 0; k < cuts; k++) {
        const { x, y } = node.getPointAtLength((long * k) / cuts);
        snip(x, y, k);
      }
    } else {
      sharp.forEach((from, side) => {
        const to = sharp[side + 1] ?? sharp[0] + all.length;
        const [a, b] = [all[from], all[to % all.length]];
        const by = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 1; // measured along x or y
        snip(...a, side);
        for (let k = from; k < to; k++) {
          const [p, q] = [all[k % all.length], all[(k + 1) % all.length]];
          const up = Math.sign(q[by] - p[by]);
          if (!up) continue;
          for (
            let n = up * (Math.floor((up * p[by]) / step) + 1);
            up * (q[by] - n * step) >= 0;
            n += up
          ) {
            const u = (n * step - p[by]) / (q[by] - p[by]);
            // Beside a corner a cut has no slip yet, so that a new one does not pop out.
            const near = Math.min(
              1,
              Math.abs(n * step - a[by]) / step,
              Math.abs(b[by] - n * step) / step,
            );
            snip(
              p[0] + (q[0] - p[0]) * u,
              p[1] + (q[1] - p[1]) * u,
              1000 * (side + 1) + n,
              slip * near,
            );
          }
        }
      });
    }
    path.closePath();
    return path;
  };
  /** Lays one sheet down: its shadow, its cut edge, its face. `high` is how far it lies above. */
  const lay = (path, colour, edge, high, at = { x: 0, y: 0 }, c = ctx) => {
    c.save();
    c.shadowColor = "rgb(12 16 48 / 0.5)";
    c.shadowBlur = 5 + 1.5 * high;
    c.shadowOffsetX = LAMP.x * high;
    c.shadowOffsetY = LAMP.y * high;
    c.fillStyle = edge;
    c.fill(path);
    c.restore();
    c.save();
    c.clip(path);
    c.translate(1.6, 2.4); // the face begins a little below the edge: that is the thickness
    c.fillStyle = colour;
    c.fill(path);
    c.translate(-1.6, -2.4);
    fibre.setTransform(new DOMMatrix([1, 0, 0, 1, Math.round(at.x), Math.round(at.y)]));
    c.fillStyle = fibre;
    c.fill(path);
    c.restore();
  };
  const nodes = (name) => [...document.querySelectorAll(`#s .${name}`)];
  const place = (name) => parts(name)[0];

  play(() => {
    const table = new Path2D();
    table.rect(0, 0, W, H);
    ctx.fillStyle = "#a9d8d2";
    ctx.fill(table);
    ctx.fillStyle = fibre;
    ctx.fill(table);

    const water = [
      ["#63b5b8", "#a5dcd8"],
      ["#2f8295", "#74bcc4"],
      ["#1c4a6e", "#5587a6"],
    ];
    const [beam] = parts("beam"),
      ball = place("ball"),
      body = place("fish");
    const sea = (i) =>
      lay(
        cut(nodes(`deep-${i + 1}`)[0], { cuts: 88, slip: 1.4 }),
        water[i][0],
        water[i][1],
        20 + 7 * i,
      );
    sea(0);
    sea(1);

    // Tracing paper: light goes through, so what lies under it still shows.
    if (beam.seen) {
      ctx.globalAlpha = 0.93;
      lay(beam.path, "#ffe58c", "#fffbe0", 7);
      ctx.globalAlpha = 1;
    }
    sea(2);
    for (const node of nodes("snow")) {
      const r = Number(node.getAttribute("r"));
      if (r > 2.4) lay(cut(node, { cuts: 9, slip: 0.5 }), "#e9f6ee", "#ffffff", 3);
    }

    for (const p of parts("barbel")) {
      ctx.save();
      ctx.shadowColor = "rgb(12 16 48 / 0.45)";
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 7;
      ctx.lineCap = "round";
      ctx.lineWidth = p.line;
      ctx.strokeStyle = "#5b1836";
      ctx.stroke(p.path);
      ctx.restore();
    }
    for (const n of nodes("lure"))
      lay(cut(n, { cuts: 9, slip: 0.8 }), "#ffd23f", "#fff3c0", 6, place("lure").home);
    for (const n of nodes("fin")) lay(cut(n, { cuts: 18 }), "#7c1f45", "#c97a92", 10, body.home);
    lay(cut(nodes("jaw")[0], { cuts: 18 }), "#8f2550", "#d2849c", 9, body.home);
    lay(parts("teeth")[0].path, "#fff6e3", "#ffffff", 4, body.home);
    lay(cut(nodes("fish")[0], { step: 32 }), "#b8325f", "#f0a3b6", 15, body.home);
    lay(parts("teeth")[1].path, "#fff6e3", "#ffffff", 4, body.home);
    lay(cut(nodes("eye")[0], { cuts: 14, slip: 1 }), "#fff6e3", "#ffffff", 6, body.home);
    lay(cut(nodes("pupil")[0], { cuts: 9, slip: 0.8 }), "#1b1636", "#5a5480", 3, body.home);
    ctx.lineCap = "round";
    for (const p of parts("gill")) {
      ctx.strokeStyle = "#7c1f45";
      ctx.lineWidth = p.line;
      ctx.stroke(p.path);
    }
    for (const n of nodes("spot"))
      lay(cut(n, { cuts: 9, slip: 0.7 }), "#bff4ff", "#ffffff", 3, body.home);

    for (const p of parts("cable")) {
      ctx.save();
      ctx.shadowColor = "rgb(12 16 48 / 0.4)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetX = 9;
      ctx.lineWidth = 7;
      ctx.strokeStyle = "#f7ecd2";
      ctx.stroke(p.path);
      ctx.restore();
    }
    for (const n of nodes("skid")) lay(cut(n), "#1d2146", "#666b9b", 12, ball.home);
    for (const n of nodes("port")) lay(cut(n), "#e0662f", "#ffb890", 10, ball.home);
    for (const n of nodes("glass"))
      lay(cut(n, { slip: 0.8 }), beam.seen ? "#fffdf0" : "#1d2146", "#ffffff", 4, ball.home);
    lay(cut(nodes("ball")[0], { cuts: 27, slip: 2 }), "#f58a3c", "#ffd0a4", 24, ball.home);
    lay(cut(nodes("hatch")[0], { cuts: 16 }), "#ffb25c", "#ffe3b8", 10, ball.home);
    for (const n of nodes("bolt"))
      lay(cut(n, { cuts: 9, slip: 0.7 }), "#1d2146", "#666b9b", 3, ball.home);
  });
}
