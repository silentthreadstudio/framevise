// LOOK "night": light adds up. Each line is blue at Earth and gold at Venus, and where many cross
// it gets bright, so the rose is drawn by the crossings. It runs after move.js at every time.
{
  const EARTH = "111, 183, 255";
  const VENUS = "247, 194, 92";
  const SUN = "255, 236, 200";
  const canvas = document.getElementById("lines");
  const ink = canvas.getContext("2d");

  /** A soft light round a place. */
  const glow = ([x, y], r, colour, light) => {
    const soft = ink.createRadialGradient(x, y, 0, x, y, r);
    soft.addColorStop(0, `rgba(${colour}, ${light})`);
    soft.addColorStop(0.15, `rgba(${colour}, ${light * 0.5})`);
    soft.addColorStop(0.35, `rgba(${colour}, ${light * 0.2})`);
    soft.addColorStop(0.65, `rgba(${colour}, ${light * 0.05})`);
    soft.addColorStop(1, `rgba(${colour}, 0)`);
    ink.fillStyle = soft;
    ink.fillRect(x - r, y - r, 2 * r, 2 * r);
  };

  const paint = () => {
    ink.clearRect(0, 0, canvas.width, canvas.height);
    sky.views.forEach(paintView);
  };
  const paintView = ({ lines, beads, state, big, sun, venus }) => {
    ink.globalCompositeOperation = "lighter";
    ink.lineCap = "round";
    for (const { from, to, fresh, held } of lines) {
      const light = (0.27 + 0.68 * fresh) * state.lines;
      const colour = ink.createLinearGradient(...from, ...to);
      // Seen from Earth all lines meet there: each one starts dark, or the middle would burn out.
      colour.addColorStop(0, `rgba(${EARTH}, ${light * (1 - (0.95 - 0.5 * fresh) * held)})`);
      colour.addColorStop(1, `rgba(${VENUS}, ${light})`);
      ink.strokeStyle = colour;
      ink.lineWidth = 1.3 + 2 * fresh * fresh * big;
      ink.beginPath();
      ink.moveTo(...from);
      ink.lineTo(...to);
      ink.stroke();
    }
    glow(sun, 190, SUN, 0.5 * state.sunlight);
    glow(venus, 90, VENUS, 0.35 * state.planets);
    ink.fillStyle = `rgba(${VENUS}, ${0.75 * state.beads})`;
    for (const [x, y] of beads) {
      ink.beginPath();
      ink.arc(x, y, 2.6, 0, 7);
      ink.fill();
    }
  };
  window.addEventListener("hf-seek", paint);
  paint();
}
