// Where each piece is at time t. All movement is here; the look only paints.
const root = document.getElementById("root");
const T = window.TIMES[root.dataset.format];
const words = document.getElementById("words");
const tall = root.dataset.format === "9x16";
const centre = tall ? 900 : 590;

function renderAt(t) {
  const apart = 180 * Math.min(1, t / 2);
  const fall = 60 * Math.min(1, t / 2);
  for (const [id, side, drop] of [
    ["left", -1, -1],
    ["right", 1, 1],
  ]) {
    const piece = document.getElementById(id);
    piece.style.left = `${540 + side * (170 + apart) - 170}px`;
    piece.style.top = `${centre - 170 + drop * fall}px`;
  }
  words.style.opacity = T.text.split.some((s) => t >= s.on && t < s.off) ? 1 : 0;
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
