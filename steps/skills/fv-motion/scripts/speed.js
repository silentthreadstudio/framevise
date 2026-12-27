// Reads a movement: where it is fastest, how far it goes past, and if it jumps. fvSpeed.read(t => [x, y], from, to)
globalThis.fvSpeed = {
  read(place, from, to, fps = 60) {
    const at = [];
    for (let i = 0; i <= Math.round((to - from) * fps); i++)
      at.push([].concat(place(from + i / fps)));
    const step = at.slice(1).map((p, i) => Math.hypot(...p.map((v, j) => v - at[i][j])));
    const way = Math.hypot(...at.at(-1).map((v, j) => v - at[0][j]));
    const top = Math.max(...step),
      when = step.indexOf(top);
    const change = step.slice(1).map((v, i) => Math.abs(v - step[i])),
      worst = Math.max(...change);
    const unit = at.at(-1).map((v, j) => (v - at[0][j]) / (way || 1));
    const along = at.map((p) => p.reduce((s, v, j) => s + (v - at[0][j]) * unit[j], 0));
    return {
      way: Math.round(way),
      fastest: {
        second: +(from + when / fps).toFixed(3),
        partOfTime: +(when / step.length).toFixed(2),
        pxPerFrame: +top.toFixed(1),
      },
      stepsBack: +Math.max(0, -Math.min(...along)).toFixed(1),
      goesPast: +Math.max(0, Math.max(...along) - way).toFixed(1),
      biggestChangeOfSpeed: {
        second: +(from + (change.indexOf(worst) + 1) / fps).toFixed(3),
        pxPerFrame: +worst.toFixed(1),
      },
    };
  },
};
