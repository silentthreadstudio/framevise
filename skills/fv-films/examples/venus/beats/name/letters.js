/**
 * fvLetters: a dot that becomes a letter. Load it after outline.js.
 *
 *   const { d, wide } = fvLetters.at("V", 100, 790, 170);   // px: left, baseline, height
 *   const become = fvLetters.from(13, d);                   // once: from a dot of radius 13
 *   put(node, { d: become(u) });                            // u 0: the dot, 1: the letter, round [0, 0]
 *
 * The outlines are those of Geist SemiBold, 1000 units to the em: Copyright 2024 The Geist Project
 * Authors (https://github.com/vercel/geist-font.git), SIL Open Font License 1.1, https://openfontlicense.org. For
 * another word, take its letters from a font that may be used this way. Only letters of one closed
 * line work here: not A, B, D, O, P, Q, R.
 */
globalThis.fvLetters = (() => {
  const UNITS = 710; // the height of a capital
  const OUTLINES = {
    V: [717, "M24 710L280 0L438 0L694 710L556 710L359 147L161 710Z"],
    E: [
      616,
      "M80 710L80 0L567 0L567 115L211 115L211 300L547 300L547 412L211 412L211 595L559 595L559 710Z",
    ],
    N: [745, "M80 710L80 0L211 0L211 511L506 0L665 0L665 710L534 710L534 184L233 710Z"],
    U: [
      699,
      "M634 254L634 711L503 711L503 254C503 153 447 99 350 99C252 99 196 153 196 254L196 711L65 711L65 254C65 88 175 -16 350 -16C525 -16 634 88 634 254Z",
    ],
    S: [
      669,
      "M186 239L54 231C65 83 183 -12 351 -12C496 -12 615 61 615 195C615 307 513 374 365 410C287 430 204 450 202 520C201 576 251 613 322 613C404 613 461 562 471 484L603 490C587 630 482 726 324 726C171 726 68 647 68 521C68 406 169 346 310 312C430 281 481 248 481 189C482 132 431 102 356 102C259 102 202 156 186 239Z",
    ],
  };
  const moved = (d, to) =>
    d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) =>
      to(+x, +y)
        .map((v) => v.toFixed(2))
        .join(" "),
    );

  /** A letter with its foot on `base`: its outline round [0, 0], where its middle is, its width. */
  function at(letter, left, base, tall) {
    const [wide, d] = OUTLINES[letter];
    const k = tall / UNITS;
    return {
      d: moved(d, (x, y) => [(x - wide / 2) * k, (UNITS / 2 - y) * k]),
      middle: [left + (wide / 2) * k, base - tall / 2],
      wide: wide * k,
    };
  }

  /** The change from a dot of radius `r` into the outline `d`. */
  function from(r, d) {
    const [, x, y] = /M(-?[\d.]+) (-?[\d.]+)/.exec(d);
    // The dot is drawn from the side where the letter begins, so that nothing turns over.
    const start = Math.atan2(y, x);
    const on = (a) =>
      `${(r * Math.cos(start - a)).toFixed(2)} ${(r * Math.sin(start - a)).toFixed(2)}`;
    const dot = `M${on(0)}A${r} ${r} 0 0 0 ${on(Math.PI)}A${r} ${r} 0 0 0 ${on(0)}Z`;
    return fvOutline.pair(dot, d);
  }

  return { at, from };
})();
