// LOOK "thread": threads lie on each other and hide what is under them; the light comes from the
// upper left, so each one drops a shadow; at every end stands a pin.
{
  const canvas = document.getElementById("lines");
  const ink = canvas.getContext("2d");
  const BLUE = [38, 64, 110];
  const RED = [164, 57, 42];

  /** All threads at once, moved by [x, y]: one soft layer of the shadow. */
  const shadow = (lines, x, y, width, dark) => {
    ink.strokeStyle = `rgba(66, 40, 14, ${dark})`;
    ink.lineWidth = width;
    ink.beginPath();
    for (const { from, to } of lines) {
      ink.moveTo(from[0] + x, from[1] + y);
      ink.lineTo(to[0] + x, to[1] + y);
    }
    ink.stroke();
  };
  const pin = ([x, y], r) => {
    ink.fillStyle = "rgba(66, 40, 14, 0.35)";
    ink.beginPath();
    ink.ellipse(x + 1.6 * r, y + 2 * r, 1.7 * r, 1.1 * r, 0.9, 0, 7);
    ink.fill();
    const metal = ink.createRadialGradient(x - r / 3, y - r / 3, 0, x, y, r);
    metal.addColorStop(0, "#fff6dd");
    metal.addColorStop(0.5, "#c79a4b");
    metal.addColorStop(1, "#6e4a1c");
    ink.fillStyle = metal;
    ink.beginPath();
    ink.arc(x, y, r, 0, 7);
    ink.fill();
  };

  const paint = () => {
    ink.clearRect(0, 0, canvas.width, canvas.height);
    sky.views.forEach(paintView);
  };
  const paintView = ({ lines, state }) => {
    shadow(lines, 5, 8, 5, 0.1);
    shadow(lines, 3, 5, 3, 0.16);
    for (const { from, to, day } of lines) {
      // Two spools, changed once a year: thread has one colour from end to end.
      const colour = Math.floor(day / 365.256) % 2 ? RED : BLUE;
      ink.strokeStyle = `rgba(${colour}, ${0.62 * state.lines})`;
      ink.lineWidth = 1.7;
      ink.beginPath();
      ink.moveTo(...from);
      ink.lineTo(...to);
      ink.stroke();
    }
    lines.forEach(({ from, to }, i) => {
      if (i % 6 === 0) pin(from, 5);
      if (i % 12 === 0) pin(to, 5);
    });
  };
  window.addEventListener("hf-seek", paint);
  paint();
}
