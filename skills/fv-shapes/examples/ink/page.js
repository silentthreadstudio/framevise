/**
 * fvPage: the few helpers that every example page draws with.
 *
 * Use: copy it into the scene's folder and load it after motion.js. In move.js:
 *   const { make, put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: "#14213d", hot: "#f2542d" });
 *   const line = stroke(14);
 *   play((t) => put(line, { d: `M100 900L${100 + 300 * t} 900` }));
 * It draws into <svg id="s">. `play` draws whatever moment is asked for. To watch a page in a
 * browser by itself, open it with #play at the end of its address; a render never does that.
 */
globalThis.fvPage = ({ ink = "#111111", hot = "#e4572e" } = {}) => {
  const stage = document.getElementById("s");
  const DUR = Number(document.getElementById("root").dataset.duration);
  /** Sets attributes; numbers are cut to three places so that a frame is always the same text. */
  function put(node, given) {
    for (const k in given) {
      node.setAttribute(k, typeof given[k] === "number" ? +given[k].toFixed(3) : given[k]);
    }
  }
  const make = (tag, given = {}, into = stage) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    put(node, given);
    into.appendChild(node);
    return node;
  };
  const stroke = (width = 12, color = ink, into = stage) =>
    make(
      "path",
      {
        fill: "none",
        stroke: color,
        "stroke-width": width,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
      into,
    );
  const dot = (color = hot, into = stage) => make("ellipse", { fill: color }, into);
  /** Puts a dot in its place; `press` flattens it and keeps its area. */
  const dotAt = (node, x, y, r, press = 0) =>
    put(node, { cx: x, cy: y, rx: Math.max(0, r / (1 - press)), ry: Math.max(0, r * (1 - press)) });
  const play = (draw) => {
    window.addEventListener("hf-seek", (e) => draw(e.detail.time));
    draw(0);
    if (location.hash !== "#play") return;
    const from = performance.now();
    setInterval(() => draw(((performance.now() - from) / 1000) % DUR), 16);
  };
  return { make, put, stroke, dot, dotAt, play, DUR };
};
