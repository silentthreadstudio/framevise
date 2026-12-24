// Where the dot is at time t. All movement is here; the look only paints.
const root = document.getElementById("root");
const T = window.TIMES[root.dataset.format];
const dot = document.getElementById("dot");
const words = document.getElementById("words");
const tall = root.dataset.format === "9x16";
const centre = tall ? 900 : 590;
const most = tall ? 800 : 700;

function renderAt(t) {
  const size = 240 + (most - 240) * Math.min(1, t / 2);
  dot.style.left = `${540 - size / 2}px`;
  dot.style.top = `${centre - size / 2}px`;
  dot.style.width = `${size}px`;
  dot.style.height = `${size}px`;
  words.style.opacity = T.text.grow.some((s) => t >= s.on && t < s.off) ? 1 : 0;
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
