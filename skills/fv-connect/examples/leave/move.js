// A painted boat slides out of its picture and falls into the real water below. Its place stays empty.
// What is already here that can be the next thing? The boat. It only has to be let out.
const { mix, span, travel, glide, ring, chance } = fvMotion;
const { curve, poses, follow } = fvKeys;
const { make, put, dotAt, dot, play } = fvPage();

// 3 TIMES. What follows from the weight is worked out below, not chosen.
const G = 4200, // px/s²: one gravity for everything here
  SLIP = 1.5, // the third wave is too much for the nail
  EDGE = 2.42, // the boat hangs over the edge, and rests
  GO = 2.86, // it tips and falls
  BACK = 4.95; // we go back, to see both places

// 1 SHAPE: two places in one world. The second is drawn first, and says where a boat floats.
const bowl = { x: 850, y: 1960, r: 350, level: 1810, half: 316 };
const picture = { x: 440, y: 800, w: 640, h: 500, sea: 850 };
const nail = { x: picture.x, y: 392 };

const world = make("g");
const path = (d, part, into = world, wide) =>
  make("path", { d, class: part, ...(wide && { "stroke-width": wide }) }, into);
const disc = (cx, cy, r, part, into = world) => make("circle", { cx, cy, r, class: part }, into);
const under = bowl.y + bowl.r;
path(`M-900 ${under}H2500V${under + 60}H-900Z`, "table");
path(`M-900 ${under + 60}H2500V4000H-900Z`, "table-front");

/** The boat's own outline, its middle at the water line. The empty place is this same outline. */
const HULL = "M-118 -34H122L82 36H-76Z",
  SAILS = "M14 -48V-206L104 -48ZM-22 -48V-170L-92 -48Z",
  MAST = "M-10 -34V-216H2V-34Z";
const BOAT = HULL + SAILS + MAST;

// ---- the picture on the wall
const frame = make("g", {}, world);
const string = path("", "string", world, 7);
disc(nail.x, nail.y, 13, "nail");
/** A board as large as the picture and `rim` more on each side. */
const board = (rim, part, into = frame, dx = 0, dy = 0) => {
  const [w, h] = [picture.w / 2 + rim, picture.h / 2 + rim];
  return path(
    `M${picture.x - w + dx} ${picture.y - h + dy}h${2 * w}v${2 * h}h${-2 * w}Z`,
    part,
    into,
  );
};
board(50, "shade", frame, 16, 26);
board(50, "frame");
board(14, "frame-in");
board(0, "cut", make("clipPath", { id: "pane" }));
const painting = make("g", { "clip-path": "url(#pane)" }, frame);
board(0, "sky", painting);
disc(picture.x + 190, picture.y - 130, 48, "sun", painting);
const farSea = path("", "sea-far", painting),
  nearSea = path("", "sea", painting);
// THE TRACE: the same outline, in the colour of bare paper. The boat uncovers it as it goes.
const empty = path(BOAT, "empty", frame);

// Its shadow lies on the wall, so it goes behind the bowl and never has to be switched off.
const shadow = path(BOAT, "shade");

// ---- the bowl: back water, the boat, front water, what swims in it, glass
disc(bowl.x, bowl.y, bowl.r - 4, "cut", make("clipPath", { id: "round" }));
const inside = { "clip-path": "url(#round)" };
const back = path("", "water", make("g", inside, world));

const boat = make("g", {}, world);
const thick = path(BOAT, "boat-side", boat);
path(MAST, "mast", boat);
path(SAILS, "sail", boat);
path(HULL, "hull", boat);

const wet = make("g", inside, world);
const front = path("", "water-front", wet);
const fish = make("g", {}, wet);
const tail = path("M0 0L70 -40Q52 0 70 40Z", "fin", fish);
path("M-78 4C-50 -46 30 -44 60 0C30 44 -50 46 -78 4Z", "fish", fish);
const fin = path("M0 0L34 34L-14 26Z", "fin", fish);
disc(-44, -8, 7, "eye", fish);
const bubbles = Array.from({ length: 12 }, () => dot("bubble", wet));
const drops = Array.from({ length: 16 }, () => dot("water-drop", world));
const [bx, by] = [bowl.x, bowl.y - 250];
path(`M${bx - 245} ${by}A350 350 0 1 0 ${bx + 245} ${by}`, "glass", world, 16);
path(`M${bx - 278} ${by}h40M${bx + 238} ${by}h40`, "glass", world, 26);
path(`M${bx - 262} ${by + 340}A280 280 0 0 0 ${bx - 130} ${by + 495}`, "shine", world, 20);

// 2 PATH. The painted sea works harder and harder; the boat rides it, the frame answers late.
const rough = curve([
  [0, 5],
  [0.5, 9],
  [1.4, 30],
  [SLIP + 0.3, 34],
  [GO, 10],
  [GO + 0.9, 0],
]);
const wave = (x, t, k = 1) => rough(t) * k * Math.sin(x / 92 - 6.4 * t);
const tilt = (t) => (wave(440 + 40, t) - wave(440 - 40, t)) * 0.33; // degrees: the slope under it
const lean = follow((t) => (t < SLIP ? 0.5 * tilt(t) : t < GO ? 12 : 3.4), 9.5, 0.3);

/** A point of the picture, and an angle in it, as they stand on the wall. The frame turns round its nail. */
function onWall(t, x, y) {
  const a = (lean(t) * Math.PI) / 180,
    dx = x - nail.x,
    dy = y - nail.y;
  return [
    nail.x + dx * Math.cos(a) - dy * Math.sin(a),
    nail.y + dx * Math.sin(a) + dy * Math.cos(a),
  ];
}
/** The boat while the picture still holds it: down the slope faster and faster, then up on the wood. */
const RUN = 372, // from its place to where it hangs over the frame
  FREE = EDGE - 0.16 - SLIP;
function inPicture(t) {
  const s = Math.max(0, t - SLIP),
    fast = G * Math.sin((13.5 * Math.PI) / 180); // the slope of the picture, nothing else
  const far = (fast * FREE * FREE) / 2;
  const slid =
    s < FREE ? (fast * s * s) / 2 : glide(s, [FREE, far, fast * FREE], [FREE + 0.2, RUN, 0]);
  const over = travel(slid, 170, 260);
  const x = picture.x + slid;
  return { x, y: picture.sea + wave(x, t) * (1 - over) - 34 * over, over };
}
/** The slope of the sea under it, in degrees, until it slides. */
const rides = (t) => tilt(t) * (1 - travel(t, SLIP, SLIP + 0.2));

// THE MEASURE: where it lets go, and how long it falls until the water of the second place.
const last = inPicture(GO),
  from = onWall(GO, last.x, last.y),
  TIPPED = lean(GO);
const FALL = Math.sqrt((2 * (bowl.level - from[1])) / G),
  HIT = GO + FALL;
// It tips over the edge: its speed to the side grows for PUSH seconds, then nothing pushes any more.
const PUSH = 0.24;
const sideways = (bowl.x - 20 - from[0]) / (FALL + PUSH / 2);
// Its own turning, one curve from the first doubt to the last rocking: no seam where it lets go.
const own = curve([
  [EDGE - 0.05, 0],
  [EDGE + 0.12, 3],
  [GO - 0.14, -7], // it leans back first
  [GO, 9],
  [HIT + 0.02, 68 - TIPPED],
  [HIT + 0.16, 74 - TIPPED],
  [HIT + 0.66, -17 - TIPPED],
  [HIT + 1.04, 11 - TIPPED],
  [HIT + 1.44, -7 - TIPPED],
  [HIT + 1.85, 4 - TIPPED],
  [HIT + 2.3, -2 - TIPPED],
  [HIT + 2.8, -TIPPED],
]);
// In the water nothing is thrown any more: it is braked, comes up like a cork, and calms down.
const deep = curve([
  [HIT + 0.24, 196],
  [HIT + 0.68, -58],
  [HIT + 1.02, 27],
  [HIT + 1.36, -13],
  [HIT + 1.7, 6],
  [HIT + 2.05, 0],
]);
function boatAt(t) {
  if (t <= GO) {
    const p = inPicture(t);
    const [x, y] = onWall(t, p.x, p.y);
    const s = Math.max(0, t - GO + PUSH);
    return {
      x: x + (sideways * s * s) / 2 / PUSH,
      y,
      turn: rides(t) + lean(t) + own(t),
      out: p.over,
    };
  }
  const s = Math.min(t, HIT) - GO;
  const braked = t < HIT ? 0 : 1 - Math.exp(-9 * (t - HIT));
  const calm = 5 * Math.sin(2.1 * t) * span(t, HIT + 1.4, HIT + 2.4);
  const y = t < HIT ? from[1] + (G * s * s) / 2 : bowl.level + calm;
  const under =
    t < HIT ? 0 : t < HIT + 0.24 ? glide(t, [HIT, 0, 1500], [HIT + 0.24, 196, 0]) : deep(t);
  return {
    x: from[0] + sideways * (PUSH / 2 + s + braked / 9),
    y: y + under,
    turn: TIPPED + own(t),
    out: 1,
  };
}

// The fish: it notices, flees, waits, and comes back to look. The tail reads the same keys later.
const swim = poses([
  [0, { x: 760, y: 2110, turn: 4 }],
  [HIT - 0.02, { x: 730, y: 2116, turn: 2 }],
  [HIT + 0.34, { x: 640, y: 1970, turn: 38 }],
  [HIT + 1.05, { x: 652, y: 1996, turn: 10 }],
  [HIT + 1.95, { x: 760, y: 2082, turn: 26 }],
  [HIT + 2.6, { x: 748, y: 2076, turn: 22 }],
]);

const down = curve([
  [GO - 0.06, 0],
  [HIT + 0.1, 1],
  [HIT + 0.55, 1.03],
  [HIT + 1, 1],
]);
const surface = (t) => {
  const s = Math.max(0, t - HIT),
    big = 46 * Math.exp(-1.9 * s) * Math.sin(Math.min(1, s * 9) * 1.57);
  let d = "";
  for (let i = -6; i <= 6; i++) {
    const x = (i / 6) * bowl.half;
    const y = s > 0 ? -big * Math.cos(9.5 * s) * Math.cos((Math.PI * i) / 6) : 0;
    d += `${i > -6 ? "L" : "M"}${bowl.x + x * 1.1} ${(bowl.level + y + 3 * Math.sin(i + 2 * t)).toFixed(2)}`;
  }
  return `${d}V2400H${bowl.x - 400}Z`;
};
const sea = (t, high, k, shift) => {
  let d = "";
  for (let x = 90; x <= 790; x += 20)
    d += `${x > 90 ? "L" : "M"}${x} ${(picture.sea + high + wave(x + shift, t, k)).toFixed(2)}`;
  return `${d}V1100H90Z`;
};

play((t) => {
  // The camera leaves a little after the boat, and at the end goes back until both places are seen.
  const e = down(t - 0.06),
    wide = travel(t, BACK, BACK + 1.25);
  const zoom = 1.14 * (0.75 / 1.14) ** wide * 1.012 ** (t - 1);
  const look = [mix(mix(472, 800, e), 640, wide), mix(mix(810, 1950, e), 1500, wide)];
  const jolt = 9 * ring(t - HIT, 9, 11);
  put(world, {
    transform: `translate(540 ${960 + jolt}) scale(${zoom}) translate(${-look[0]} ${-look[1]})`,
  });

  const a = lean(t);
  put(frame, { transform: `rotate(${a} ${nail.x} ${nail.y})` });
  const [lx, ly] = onWall(t, picture.x - 230, picture.y - 300),
    [rx, ry] = onWall(t, picture.x + 230, picture.y - 300);
  put(string, { d: `M${lx} ${ly}L${nail.x} ${nail.y}L${rx} ${ry}` });
  put(farSea, { d: sea(t, -46, 0.55, 150) });
  put(nearSea, { d: sea(t, 6, 1, 0) });
  const left = inPicture(Math.min(t, SLIP));
  put(empty, { transform: `translate(${left.x} ${left.y}) rotate(${rides(Math.min(t, SLIP))})` });

  const b = boatAt(t);
  const pose = `rotate(${b.turn})`;
  put(boat, { transform: `translate(${b.x} ${b.y}) ${pose}` });
  put(thick, { transform: `rotate(${-b.turn}) translate(${7 * b.out} ${8 * b.out}) ${pose}` });
  const far = b.out * (t < GO ? 20 : 20 + 34 * span(t, GO, GO + 0.3));
  put(shadow, {
    transform: `translate(${b.x + far} ${b.y + 1.3 * far}) ${pose}`,
  });

  put(back, { d: surface(t) });
  put(front, { d: surface(t) });
  drops.forEach((d, i) => {
    const s = t - HIT,
      side = i % 2 ? 1 : -1;
    const vx = side * (90 + 420 * chance(i)),
      vy = -(620 + 900 * chance(i, 1)) * (1 - 0.3 * chance(i));
    const y = bowl.level + vy * s + (G * s * s) / 2;
    dotAt(
      d,
      bowl.x - 20 + side * 60 + vx * s,
      y,
      s > 0 && y < bowl.level + 6 ? 9 + 13 * chance(i, 2) : 0,
    );
  });
  bubbles.forEach((d, i) => {
    const s = t - HIT - 0.1 - 0.5 * chance(i, 3);
    const y = bowl.level + 190 - 60 * chance(i) - 330 * s;
    dotAt(
      d,
      bowl.x - 110 + 220 * chance(i, 1) + 9 * Math.sin(12 * s + i),
      y,
      s > 0 && y > bowl.level + 14 ? 6 + 9 * chance(i, 2) : 0,
    );
  });

  const beat = Math.sin(7 * t + 26 * span(t, HIT, HIT + 0.4));
  put(fish, {
    transform: `translate(${swim(t, "x") + 5 * Math.sin(1.3 * t)} ${swim(t, "y") + 6 * Math.sin(1.9 * t)}) rotate(${swim(t, "turn")})`,
  });
  put(tail, {
    transform: `translate(44 0) rotate(${0.8 * (swim(t, "turn") - swim(t - 0.12, "turn"))}) scale(${1 - 0.22 * beat} 1)`,
  });
  put(fin, { transform: `translate(-6 14) rotate(${14 * beat})` });
});
