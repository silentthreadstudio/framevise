/**
 * The storyboard's things and one camera, for the whole film. Each scene has a copy of this file,
 * because a page reads only its own folder: change one, copy it to the others.
 * Every part has its name as its class, so that look/look.css can paint it later.
 */
globalThis.world = () => {
  const { chance, clamp, mix, travel } = fvMotion;
  const page = fvPage();
  const { make, put } = page;
  const all = make("g");
  const group = () => make("g", {}, all);
  const part = (name, d, into = all) => make("path", { class: name, d }, into);

  part("ground", "M-160 1500H1240");
  part("rail", "M-160 1070H1240M-160 1310H1240");
  part("post", "M492 1500V940L540 880L588 940V1500Z");
  const flakes = Array.from({ length: 40 }, () => make("circle", { class: "flake" }, all));
  const mitten = group();
  part(
    "wool",
    "M-84 0L-104 -190C-116 -390 -80 -470 0 -470C80 -470 116 -390 104 -250" +
      "C130 -310 180 -340 208 -308C234 -274 190 -180 96 -96L84 0Z",
    mitten,
  );
  make("rect", { class: "cuff", x: -112, y: -70, width: 224, height: 96, rx: 24 }, mitten);
  const cap = part(
    "snow",
    "M-104 -400C-150 -440 -90 -540 0 -540C90 -540 150 -440 104 -400Z",
    mitten,
  );
  const drift = part("snow", "M-20 0C160 -90 320 -20 540 -60C740 -96 920 -10 1100 -70V900H-20Z");

  /**
   * The camera and the falling snow at second `t` of the FILM. Every scene asks these, so nothing
   * can jump at a join. No flake starts after `stop`, and none crosses the words above.
   */
  const outside = (t, stop) => {
    const u = travel(t, 2.9, 5.1);
    const [x, y, k] = [540, mix(960, 1640, u), 2.1 ** u];
    put(all, {
      transform: `translate(${x} ${y}) scale(${k}) translate(-540 ${-mix(960, 1010, u)})`,
    });
    flakes.forEach((flake, i) => {
      const long = 2.4 + 0.8 * chance(i, 1); // seconds from the sky to the ground
      const begun = Math.floor(t / long + chance(i)) - chance(i);
      const fallen = t / long - begun;
      const r = begun * long > stop ? 0 : (8 + 8 * chance(i, 3)) * clamp(6 * fallen);
      const side = 1080 * chance(i, 2) + 26 * Math.sin(1.6 * t + i);
      put(flake, { cx: side, cy: 330 + 1250 * fallen, r });
    });
  };
  /** The mitten stands on the post, turned by `turn` degrees round its foot. */
  const lean = (turn) => put(mitten, { transform: `translate(540 1010) rotate(${turn})` });
  /** Snow: 0 none, 1 all of it. */
  const snowed = (u) => {
    put(drift, { transform: `translate(0 ${mix(1620, 1380, u)})` });
    put(cap, { transform: `translate(0 ${mix(-470, 0, u)}) scale(${u})` });
  };
  /** The words of beat.json, each shown between its own `on` and `off`. */
  const T = window.TIMES[document.getElementById("root").dataset.format];
  const words = (t) => {
    for (const [id, times] of Object.entries(T.text)) {
      const shown = times.some(({ on, off }) => t >= on && t < off);
      document.getElementById(id).style.opacity = shown ? 1 : 0;
    }
  };
  return { ...page, all, mitten, outside, lean, snowed, words, T };
};
