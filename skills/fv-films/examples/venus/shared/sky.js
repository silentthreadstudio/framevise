/**
 * sky: the numbers of the film and the one drawing that every scene shows.
 *
 * A scene's move.js says what the sky is doing at time t, and nothing else:
 *   sky.play((t) => ({ day, zoom, x, y, stand, … }));
 * This file works out where everything is then. look/ paints it. sound.mjs reads the same numbers.
 *
 * To tell another story with it: 1 NUMBERS (which two things, how far, how fast) and `lineOf`
 * (what one line means). The rest draws whatever these say.
 */
globalThis.sky = (() => {
  const { clamp, mix, span, travel, arrive } = fvMotion;

  // 1 NUMBERS. NASA's Venus fact sheet; every number has its row in research/facts.json.
  const EARTH = { year: 365.256, away: 1 };
  const VENUS = { year: 224.701, away: 0.723 };
  const EVERY = 4; // days from one line to the next
  const LAP = 2920; // eight years: 730 lines
  const MEET = 1 / Math.abs(1 / VENUS.year - 1 / EARTH.year); // from one close pass to the next: 583.92 days

  /** Days that a planet has gone since day 0, when both stand in one line with the Sun. */
  function gone(planet, day) {
    // After eight years both are 2 degrees short of their first place. The sky makes that good in
    // the first 40 days of each new round, so that it runs exactly over the first.
    const short = Math.round(LAP / planet.year) * planet.year - LAP;
    const made = (round) => span(day, round * LAP, round * LAP + 40);
    return day + short * (made(1) + made(2));
  }
  /** Where a planet stands, seen from above: the Sun is [0, 0], Earth is 1 away from it. */
  function place(planet, day) {
    const angle = Math.PI + (2 * Math.PI * gone(planet, day)) / planet.year;
    return [planet.away * Math.cos(angle), planet.away * Math.sin(angle)];
  }
  /** What one line means: from Earth to Venus, on one day. */
  const lineOf = (day) => [place(EARTH, day), place(VENUS, day)];
  const LINES = Array.from({ length: LAP / EVERY }, (_, i) => ({
    day: i * EVERY,
    ends: lineOf(i * EVERY),
  }));
  /** How far Venus is from Earth: 0.28 at its nearest, 1.72 at its farthest. */
  const apart = (day) => {
    const [e, v] = lineOf(day);
    return Math.hypot(v[0] - e[0], v[1] - e[1]);
  };

  /** The days of the close passes in the second round. */
  const NEAR = Array.from({ length: Math.round(LAP / MEET) }, (_, i) => LAP + (i + 1) * MEET);

  /** Seen from Earth, Venus goes back past the line on which it was nearest. When it is on this line
      again, its way has crossed itself: the loop is closed, 43 days after the close pass. */
  const CLOSES = (() => {
    const [toX, toY] = lineOf(NEAR[0]).reduce(([ex, ey], [vx, vy]) => [vx - ex, vy - ey]);
    const side = (after) => {
      const [[ex, ey], [vx, vy]] = lineOf(NEAR[0] + after);
      return Math.sign(toX * (vy - ey) - toY * (vx - ex));
    };
    let days = 1;
    while (side(days) === side(1)) days += 0.1;
    return days;
  })();

  /** How fast the light runs through the finished lines: days in a second. */
  const LIGHT = 195;

  // 2 JOINS. The state in which a scene begins, and in which the one before it ends: [value, change
  // in a second]. Both scenes read it here, so the picture cannot jump between them. `zoom` is kept
  // as a logarithm: then a long way in feels as even as a short one.
  const MID = (1 + VENUS.away) / 2; // between the two paths: there the first line stands
  const JOINS = {
    rose: { day: [40, 30], zoom: [0.14, -0.15], x: [0.6 - MID, 0.25], y: [-0.1, 0.08] },
    turn: { day: [LAP, 0], zoom: [0.08, 0.012] },
    loops: { day: [LAP + 292, 200], zoom: [0.08, 0] },
    name: { day: [2 * LAP + CLOSES + 8, 5], zoom: [0.08, 0] },
  };
  /** One value from one join to another, or to any [value, change in a second]. */
  const between = (t, from, to, a, b) => fvMotion.glide(t, [from, ...a], [to, ...b]);

  // 3 LAYOUT. Each format has its own: where the middle is, and how many pixels Earth is from the
  // Sun when zoom is 1.
  // `tail` is the day from which the orbits are drawn: in 9x16 they start below the words.
  // `close` is how much nearer the camera comes at the first loop: the figure must not reach the words.
  // At the end `aside` is where the loops go, `rose` where the rose is drawn again: x, y, size.
  // `word` is where the last word stands: left, foot, height of a capital.
  const LAYOUT = {
    "16x9": {
      middle: [1345, 540],
      size: 432,
      tail: -34,
      close: 1.8,
      aside: [440, 622, 258],
      rose: [1360, 622, 247],
      word: [132, 292, 150],
    },
    "9x16": {
      middle: [540, 1230],
      size: 460,
      tail: -21,
      close: 1.45,
      aside: [540, 712, 247],
      rose: [540, 1376, 236],
      word: [78, 380, 170],
    },
  };
  /** Seen from Earth the figure is 1.72 times as wide. It is made smaller by just so much. */
  const room = (stand) => (1 + (VENUS.away + stand) ** 12) ** (-1 / 12);
  // sound.mjs has no page: it reads the times of the first format.
  const format = () => globalThis.document?.getElementById("root").dataset.format ?? "16x9";
  const layout = () => LAYOUT[format()];
  const times = () => globalThis.TIMES[format()];

  /** What a scene does not say. */
  const REST = {
    fresh: 1,
    sunlight: 1,
    planets: 1,
    trace: 1,
    ground: 0, // we stand on Earth: its name is to the right of it, and the Sun's is under it
    x: 0,
    y: 0,
    stand: 0,
    lines: 1,
    beads: 0,
    live: 0,
    still: [0, 0], // a line from Earth that stays where Venus stood: the day, and how much of it is there
    names: [0, 0, 0],
    pen: 4,
    path: [0, 0], // the days of Venus's own way that are drawn
    since: 0, // the way before this day is old, and `old` says how much of it is seen
    old: 1,
  };

  /** What look.js paints: one entry for each view. */
  const views = [];
  /** Draws one view of the sky. Called twice, it draws two: the last scene shows both. */
  function play(at) {
    const { tail, ...home } = layout();
    const view = {};
    views.push(view);
    const { make, put, stroke, dot, dotAt, play: run } = fvPage();

    const ringEarth = stroke(2.5, "ring-earth");
    const old = stroke(3, "ring-venus");
    const ringVenus = stroke(3, "ring-venus");
    const swing = make("path", { class: "swing" });
    const still = stroke(4, "still");
    const live = stroke(5, "live");
    const sun = dot("sun");
    const loops = NEAR.map(() => stroke(6, "loop"));
    const call = make("ellipse", { class: "call", fill: "none" });
    const earth = stroke(20, "earth");
    const streak = stroke(20, "streak");
    const venus = dot("venus");
    // Only the words on screen change with the subject: the classes stay, look/ paints by them.
    const names = [
      ["name-earth", "Earth", VENUS.away < 1],
      ["name-venus", "Venus", VENUS.away > 1],
      ["name-sun", "Sun", false],
    ].map(([part, word, left]) => {
      const node = make("text", { class: part });
      node.textContent = word;
      return { node, away: left ? -34 : 34 };
    });
    const count = document.getElementById("count");
    const shown = [...document.querySelectorAll("[data-text]")];

    /** From a place on one day to the picture. `stand` 0: the Sun stays. 1: Earth does. */
    const lens = ({ middle = home.middle, size = home.size, ...s }) => {
      const long = size * Math.exp(s.zoom) * room(s.stand);
      const see = ([x, y], day) => {
        const [ex, ey] = place(EARTH, day);
        return [
          middle[0] + long * (x - s.stand * ex - s.x),
          middle[1] - long * (y - s.stand * ey - s.y),
        ];
      };
      return see;
    };

    run((t) => {
      const s = { ...REST, ...at(t) };
      const { size = home.size } = s;
      const see = lens(s);
      const seen = (planet, day) => see(place(planet, day), day);
      const path = (planet, from, to, step = 3) => {
        const n = Math.max(1, Math.ceil((to - from) / step));
        const points = Array.from({ length: n + 1 }, (_, i) =>
          seen(planet, from + ((to - from) * i) / n)
            .map((v) => v.toFixed(1))
            .join(" "),
        );
        return `M${points.join("L")}`;
      };

      // Every line that has been drawn by this day, for the canvas of look/look.js.
      const lines = [];
      const beads = [];
      for (const { day, ends } of LINES) {
        const grown = s.grown ? s.grown(day / EVERY) : span(s.day, day, day + s.pen);
        if (grown <= 0) continue;
        const [a, b] = ends.map((end) => see(end, day));
        if (s.beads) beads.push(b); // Venus is one dot on every line: they are the way that it takes
        // `sweep`: a day that runs through the finished lines again, and lights them.
        const age = s.sweep === undefined ? s.day - day : (s.sweep - day + LAP) % LAP;
        lines.push({
          from: a,
          to: [mix(a[0], b[0], grown), mix(a[1], b[1], grown)],
          fresh: s.fresh * (1 - span(age, 12, 110)),
          held: s.stand,
          day,
        });
      }

      const now = seen(EARTH, s.day);
      const then = seen(VENUS, s.day);
      const centre = see([0, 0], s.day);
      const big = Math.exp(s.zoom / 2) * Math.sqrt(size / home.size); // discs grow less than distances

      const fine = 3 / Math.max(1, Math.exp(s.zoom)); // seen close, a way needs more points
      put(ringEarth, {
        d: path(EARTH, Math.max(tail, s.day - 366), s.day, fine),
        opacity: s.trace,
      });
      const [begin, end] = s.path;
      const cut = clamp(s.since, begin, end);
      put(old, { d: path(VENUS, begin, cut, fine), opacity: cut > begin ? s.trace * s.old : 0 });
      put(ringVenus, { d: path(VENUS, cut, end, fine), opacity: s.trace });
      put(live, { d: `M${now.join(" ")}L${then.join(" ")}`, opacity: s.live });
      const stood = seen(VENUS, s.still[0]);
      const reach = now.map((v, i) => mix(v, stood[i], 1.5 * s.still[1]));
      put(still, { d: `M${now.join(" ")}L${reach.join(" ")}`, opacity: s.still[1] > 0 ? 1 : 0 });
      // How far Venus has gone back from there: all that the line has passed over.
      put(swing, {
        d: `M${now.join(" ")}${path(VENUS, s.still[0], s.day, 2).replace("M", "L")}Z`,
        opacity: s.still[1],
      });
      dotAt(sun, ...centre, 15 * big);
      put(sun, { opacity: Math.sqrt(s.sunlight) });

      // At speed a planet is a streak: the way it goes in one frame.
      const blur = Math.min(6, s.blur ?? 0);
      put(earth, {
        d: path(EARTH, s.day - blur, s.day + 0.01, 2),
        "stroke-width": 26 * big,
        opacity: Math.max(s.planets, s.stand),
      });
      put(streak, {
        d: path(VENUS, s.day - blur, s.day + 0.01, 2),
        "stroke-width": 24 * big,
        opacity: s.planets,
      });
      dotAt(venus, ...then, 12 * big * (1 + (s.hit ?? 0)));
      put(venus, { opacity: s.planets });

      const ring = s.call ?? 0; // a ring that goes out from Earth
      dotAt(call, ...now, 14 + 150 * ring);
      put(call, { opacity: ring > 0 ? 1 - ring : 0, "stroke-width": 6 * (1 - ring) });
      // The loops that count: each is drawn once more, thick, when it has closed.
      loops.forEach((node, i) => {
        const there = s.loops?.[i] ?? 0;
        if (there) put(node, { d: path(VENUS, NEAR[i] - CLOSES, NEAR[i] + CLOSES, 2) });
        put(node, { opacity: there });
      });

      [now, then, centre].forEach(([x, y], i) => {
        const right = names[i].away > 0 || s.ground;
        const [dx, dy] =
          i === 2 && s.ground ? [-62, 78] : [s.ground ? 24 + 16 * big : names[i].away, 0];
        const anchor = right ? "start" : "end";
        put(names[i].node, { x: x + dx, y: y + dy, "text-anchor": anchor, opacity: s.names[i] });
      });
      if (count && s.count) count.textContent = s.count;
      titles(t);
      Object.assign(view, {
        state: s,
        lines,
        beads,
        big,
        sun: centre,
        venus: then,
      });
      s.also?.(seen);
    });

    /** Words are drawn as the lines are: uncovered from the left, and taken the same way. A text
        whose time ends with the scene stays. */
    function titles(t) {
      for (const node of shown) {
        const [when] = times().text[node.dataset.text];
        const come = arrive(t, when.on, when.on + 0.5);
        const go = when.off < times().dur ? travel(t, when.off - 0.25, when.off) : 0;
        node.style.clipPath = `inset(-20% ${100 * (1 - come)}% -20% ${100 * go}%)`;
        node.style.visibility = come > 0 && go < 1 ? "visible" : "hidden";
      }
    }
  }

  const api = {
    EARTH,
    VENUS,
    EVERY,
    LAP,
    MEET,
    MID,
    NEAR,
    CLOSES,
    LINES,
    LIGHT,
    views,
    JOINS,
    layout,
    place,
    lineOf,
    apart,
    between,
    times,
    play,
    clamp,
  };
  return api;
})();
