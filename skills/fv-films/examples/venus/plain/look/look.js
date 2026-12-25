// The animatic's paint: every line the same thin grey, every place of Venus one dot.
{
  const canvas = document.getElementById("lines");
  const ink = canvas.getContext("2d");
  const paint = () => {
    ink.clearRect(0, 0, canvas.width, canvas.height);
    sky.views.forEach(paintView);
  };
  const paintView = ({ lines, beads, state }) => {
    for (const { from, to, fresh } of lines) {
      ink.strokeStyle = `rgba(29, 36, 51, ${(0.13 + 0.6 * fresh) * state.lines})`;
      ink.lineWidth = 1.5 + 1.5 * fresh;
      ink.beginPath();
      ink.moveTo(...from);
      ink.lineTo(...to);
      ink.stroke();
    }
    ink.fillStyle = `rgba(217, 138, 36, ${state.beads})`;
    for (const [x, y] of beads) ink.fillRect(x - 2, y - 2, 4, 4);
  };
  window.addEventListener("hf-seek", paint);
  paint();
}
