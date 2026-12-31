/**
 * How each of the team moves at his work: one phrase, told in seconds, that begins and ends in the
 * drawing at rest. A phrase has its own pauses and is followed by a longer one, in which nothing
 * runs at all. Everything moves by transform and opacity alone.
 */
import type { Member } from "./team.ts";

/** Second, pose, and how it comes there from the pose before. */
type Pose = [at: number, pose: string | number, ease?: string];
/** A part of the drawing by its class, and its poses; a number is how much of it is seen. */
type Track = [part: string, ...Pose[]];

export interface Phrase {
  seconds: number;
  /** How long he rests before the next one. */
  rest: number;
  tracks: Track[];
}

const SOFT = "cubic-bezier(0.45, 0, 0.2, 1)";
const EVEN = "cubic-bezier(0.37, 0, 0.63, 1)";
const LATE = "cubic-bezier(0.16, 0.8, 0.3, 1)";
/** A thing that is thrown, and one that falls. */
const RISE = "cubic-bezier(0.333, 0.667, 0.667, 1)";
const FALL = "cubic-bezier(0.333, 0, 0.667, 0.333)";

const to = (x: number, y = 0) => `translate(${x}px, ${y}px)`;
const turn = (deg: number) => `rotate(${deg}deg)`;
const size = (x: number, y = x) => `scale(${x}, ${y})`;
const REST = "none";

/** The lids shut and open again at `at`; a slow one is a tired or a careful one. */
const blink = (at: number, slow = 1): Pose[] => [
  [at, size(1)],
  [at + 0.07 * slow, size(1, 0.06), "ease-in"],
  [at + 0.12 * slow, size(1, 0.06)],
  [at + 0.28 * slow, size(1), "ease-out"],
];

/** Where the pupils rest, from the middle of the eye. */
export const LOOKS: Record<Member, [x: number, y: number]> = {
  director: [3, 0.6],
  researcher: [2, -3],
  scout: [2.4, -0.8],
  art: [-0.4, 2.5],
  animator: [0.7, -1.6],
  sound: [-1.9, 0],
  viewer: [-4, 0],
};

/** How the ball flies: the same curve for him and for the dots he leaves on it. */
export const LEAP = { from: -24, to: 24, high: 42 };
/** Where he was in each picture of the leap, evenly in time: close together where he is slow. */
export const BETWEEN = Array.from({ length: 11 }, (_, i) => {
  const t = i / 10;
  return { t, x: LEAP.from + (LEAP.to - LEAP.from) * t, y: -LEAP.high * 4 * t * (1 - t) };
});

const PHRASES: Record<Member, Phrase> = {
  // The clapper opens slowly, waits, and shuts; then he looks to one and to the other.
  director: {
    ...{ seconds: 5.6, rest: 2.4 },
    tracks: [
      [
        "crew-clap",
        [0.35, REST],
        [1.5, turn(-23), SOFT],
        [1.95, turn(-26), EVEN],
        [2.05, turn(0), FALL],
        [2.13, turn(-3), RISE],
        [2.21, REST, FALL],
      ],
      [
        "crew-body",
        [2.04, REST],
        [2.1, size(1.025, 0.95), LATE],
        [2.34, size(0.994, 1.012), SOFT],
        [2.62, REST, EVEN],
      ],
      ["crew-lid", ...blink(2.02)],
      [
        "crew-look",
        [0.2, "rest"],
        [0.42, to(1, -4), LATE],
        [1.6, to(1, -4)],
        [1.8, to(0, 2), LATE],
        [2.75, to(0, 2)],
        [2.95, to(4, 0.4), LATE],
        [3.75, to(4, 0.4)],
        [3.98, to(-4, 0.4), LATE],
        [4.85, to(-4, 0.4)],
        [5.1, "rest", LATE],
      ],
    ],
  },
  // He reads line by line, the eye before the glass; at one place he stops and bends down to it.
  researcher: {
    ...{ seconds: 7, rest: 2.2 },
    tracks: [
      [
        "crew-glass",
        [0.15, REST],
        [0.95, to(-12, -9), SOFT],
        [1.25, to(-12, -9)],
        [2.55, to(13, -9), EVEN],
        [2.75, to(13, -9)],
        [3.4, to(-12, 9), SOFT],
        [3.6, to(-12, 9)],
        [4.35, to(3, 9), EVEN],
        [5.7, to(3, 9)],
        [6.55, REST, SOFT],
      ],
      ["crew-near", [4.55, REST], [5, size(1.13), SOFT], [5.5, size(1.13)], [5.95, REST, SOFT]],
      ["crew-lid", ...blink(3), ...blink(5.12)],
      [
        "crew-look",
        [0, "rest"],
        [0.18, to(-7, -4), LATE],
        [1.05, to(-7, -4)],
        [1.3, to(7, -1), LATE],
        [2.5, to(7, -1)],
        [2.72, to(-7, 4), LATE],
        [3.45, to(-7, 4)],
        [3.7, to(6, 2), LATE],
        [4.3, to(6, 2)],
        [4.52, to(0, 3), LATE],
        [5.65, to(0, 3)],
        [5.9, "rest", LATE],
      ],
    ],
  },
  // Something comes up at the edge of what he sees: he looks, his point swings there, and it is found.
  scout: {
    ...{ seconds: 6.6, rest: 2 },
    tracks: [
      [
        "crew-point",
        [0.6, REST],
        [1.12, turn(-85), SOFT],
        [1.4, turn(-74), EVEN],
        [1.68, turn(-78), EVEN],
        [2.75, turn(-78)],
        [3.45, turn(62), SOFT],
        [3.73, turn(51), EVEN],
        [4, turn(55), EVEN],
        [5.25, turn(55)],
        [5.85, turn(-4), SOFT],
        [6.15, REST, EVEN],
      ],
      [
        "crew-body",
        [0.65, REST],
        [1.2, turn(-4), SOFT],
        [2.8, turn(-4)],
        [3.5, turn(4), SOFT],
        [5.3, turn(4)],
        [6, REST, SOFT],
      ],
      [
        "crew-find-1",
        [0, 0],
        [0.35, 0.35, EVEN],
        [1.08, 0.35],
        [1.2, 1, LATE],
        [5.4, 1],
        [5.9, 0, EVEN],
      ],
      [
        "crew-find-2",
        [2.05, 0],
        [2.4, 0.35, EVEN],
        [3.38, 0.35],
        [3.5, 1, LATE],
        [5.6, 1],
        [6.1, 0, EVEN],
      ],
      ["crew-lit-1", [1.08, REST], [1.24, size(1.3), LATE], [1.6, REST, SOFT]],
      ["crew-lit-2", [3.38, REST], [3.54, size(1.3), LATE], [3.9, REST, SOFT]],
      ["crew-lid", ...blink(2.1), ...blink(4.95)],
      [
        "crew-look",
        [0.3, "rest"],
        [0.5, to(-4, -1), LATE],
        [2.42, to(-4, -1)],
        [2.64, to(4, 0.4), LATE],
        [5.05, to(4, 0.4)],
        [5.3, "rest", LATE],
      ],
    ],
  },
  // Two strokes, the second shorter; between them he lifts, and at the end he looks at what he did.
  art: {
    ...{ seconds: 6.8, rest: 1.8 },
    tracks: [
      [
        "crew-brush",
        [0, REST],
        [0.6, to(-28, -20), SOFT],
        [0.78, to(-28, -12), EVEN],
        [2.05, to(27, -12), EVEN],
        [2.25, to(27, -21), LATE],
        [2.95, to(-28, -10), SOFT],
        [3.13, to(-28, 0), EVEN],
        [4, to(8, 0), EVEN],
        [4.25, to(12, -14), LATE],
        [5.3, to(12, -14)],
        [6.1, REST, SOFT],
      ],
      [
        "crew-lean",
        [0.35, REST],
        [0.78, turn(5), EVEN],
        [1.35, turn(15), EVEN],
        [2.05, turn(9), EVEN],
        [2.7, turn(-8), SOFT],
        [3.13, turn(5), SOFT],
        [3.55, turn(14), EVEN],
        [4, turn(8), EVEN],
        [4.7, turn(-5), SOFT],
        [5.3, turn(-5)],
        [6.1, REST, SOFT],
      ],
      ["crew-stroke-1", [0, 1], [5.35, 1], [5.95, 0, EVEN]],
      ["crew-stroke-2", [0, 1], [5.5, 1], [6.1, 0, EVEN]],
      ["crew-draw-1", [0.78, size(0, 1)], [2.05, size(1), EVEN]],
      ["crew-draw-2", [3.13, size(0, 1)], [4, size(1), EVEN]],
      ["crew-lid", ...blink(2.5), ...blink(5.05, 1.3)],
      [
        "crew-look",
        [0.1, "rest"],
        [0.3, to(-3, 1.5), LATE],
        [0.7, to(-3, 1.5)],
        [0.9, to(1.5, 3), LATE],
        [2.2, to(1.5, 3)],
        [2.4, to(-3, 2), LATE],
        [3.1, to(-3, 2)],
        [3.3, to(1, 3), LATE],
        [4.2, to(1, 3)],
        [4.45, to(-3, 2.4), LATE],
        [5.4, to(-3, 2.4)],
        [5.65, "rest", LATE],
      ],
    ],
  },
  // A ball with weight: a small step aside, a crouch, one long leap, and a look back at its curve.
  animator: {
    ...{ seconds: 7, rest: 2.2 },
    tracks: [
      [
        "crew-across",
        [0.7, REST],
        [1.12, to(LEAP.from), "linear"],
        [2.95, to(LEAP.from)],
        [3.59, to(LEAP.to), "linear"],
        [5.75, to(LEAP.to)],
        [6.17, REST, "linear"],
      ],
      [
        "crew-hop",
        [0.7, REST],
        [0.91, to(0, -18), RISE],
        [1.12, REST, FALL],
        [2.95, REST],
        [3.27, to(0, -LEAP.high), RISE],
        [3.59, REST, FALL],
        [5.75, REST],
        [5.96, to(0, -18), RISE],
        [6.17, REST, FALL],
      ],
      [
        "crew-squash",
        [0.35, REST],
        [0.6, size(1.1, 0.88), SOFT],
        [0.72, size(0.95, 1.06), LATE],
        [0.92, REST, EVEN],
        [1.12, size(0.98, 1.03), FALL],
        [1.2, size(1.13, 0.85), LATE],
        [1.45, size(0.985, 1.02), SOFT],
        [1.65, REST, EVEN],
        [2.1, REST],
        [2.6, size(1.2, 0.78), SOFT],
        [2.84, size(1.215, 0.765), EVEN],
        [2.97, size(0.9, 1.13), LATE],
        [3.27, REST, EVEN],
        [3.58, size(0.94, 1.08), FALL],
        [3.67, size(1.26, 0.72), LATE],
        [3.97, size(0.965, 1.045), SOFT],
        [4.22, REST, EVEN],
        [5.4, REST],
        [5.65, size(1.1, 0.88), SOFT],
        [5.77, size(0.95, 1.06), LATE],
        [5.96, REST, EVEN],
        [6.17, size(0.98, 1.03), FALL],
        [6.25, size(1.13, 0.85), LATE],
        [6.5, size(0.985, 1.02), SOFT],
        [6.75, REST, EVEN],
      ],
      [
        "crew-ground",
        [0.7, REST],
        [0.91, size(0.78), RISE],
        [1.12, REST, FALL],
        [2.95, REST],
        [3.27, size(0.52), RISE],
        [3.59, REST, FALL],
        [3.67, size(1.12, 1), LATE],
        [3.97, REST, SOFT],
        [5.75, REST],
        [5.96, size(0.78), RISE],
        [6.17, REST, FALL],
      ],
      ...BETWEEN.map(({ t }, i): Track => {
        const left = 2.95 + t * 0.64 + 0.05;
        const gone = 4.7 + i * 0.05;
        return [
          `crew-between-${i}`,
          [left, 0],
          [left + 0.08, 1, LATE],
          [gone, 1],
          [gone + 0.3, 0, EVEN],
        ];
      }),
      ["crew-lid", ...blink(1.75), ...blink(5.2)],
      [
        "crew-look",
        [0.1, "rest"],
        [0.3, to(-3.4, 0.4), LATE],
        [1.95, to(-3.4, 0.4)],
        [2.2, to(3, -2.4), LATE],
        [3.25, to(3, -2.4)],
        [3.5, to(2.4, 2.4), EVEN],
        [4.05, to(2.4, 2.4)],
        [4.3, to(-3.2, -1.8), LATE],
        [5.3, to(-3.2, -1.8)],
        [5.55, to(-3.4, 0.6), LATE],
        [6.4, to(-3.4, 0.6)],
        [6.7, "rest", LATE],
      ],
    ],
  },
  // Two bars at a slow pace, the strong beats felt in the box; then he listens to the silence.
  sound: beats([0.4, 1.12, 1.84, 2.2, 2.56, 3.28, 4], new Set([0.4, 1.84, 3.28]), {
    seconds: 6.6,
    rest: 1.6,
  }),
  // The eye follows one thing from left to right, as it goes past, and thinks about it.
  viewer: {
    ...{ seconds: 6.6, rest: 2.2 },
    tracks: [
      [
        "crew-look",
        [0.1, "rest"],
        [0.26, to(-8, 2), LATE],
        [0.75, to(-8, 2)],
        [3.6, to(8, 2), EVEN],
        [4.35, to(8, 2)],
        [4.55, to(0, -4), LATE],
        [5.7, to(0, -4)],
        [5.95, "rest", LATE],
      ],
      [
        "crew-white",
        [0.12, REST],
        [0.4, to(-5, 1), LATE],
        [0.75, to(-5, 1)],
        [3.6, to(5, 1), EVEN],
        [4.35, to(5, 1)],
        [4.7, to(0, -2), LATE],
        [5.7, to(0, -2)],
        [6.1, REST, LATE],
      ],
      [
        "crew-shell",
        ...blink(2.1),
        ...blink(4.32, 1.5),
        [4.95, size(1)],
        [5.15, size(1, 1.07), LATE],
        [5.6, size(1, 1.07)],
        [5.85, size(1), EVEN],
      ],
      ["crew-seen", [0.45, 0], [0.7, 1, EVEN], [3.65, 1], [4.05, 0, EVEN]],
      ["crew-past", [0.75, to(-40)], [3.6, to(40), EVEN]],
    ],
  },
};

function beats(at: number[], strong: ReadonlySet<number>, of: Omit<Phrase, "tracks">): Phrase {
  const each = (one: (t: number, loud: boolean) => Pose[]) =>
    at.flatMap((t) => one(t, strong.has(t)));
  const wave = (late: number): Pose[][] => [
    each((t, loud) =>
      loud
        ? [
            [t + late, 0],
            [t + late + 0.05, 0.75, LATE],
            [t + late + 0.55, 0, "ease-in"],
          ]
        : [],
    ),
    each((t, loud) =>
      loud
        ? [
            [t + late, size(0.72)],
            [t + late + 0.6, size(1.18), LATE],
            [t + late + 0.61, size(0.72)],
          ]
        : [],
    ),
  ];
  const [seen1 = [], grows1 = []] = wave(0.02);
  const [seen2 = [], grows2 = []] = wave(0.13);
  return {
    ...of,
    tracks: [
      [
        "crew-cone",
        ...each((t, loud) => [
          [t, REST],
          [t + 0.06, size(loud ? 1.2 : 1.09), LATE],
          [t + (loud ? 0.2 : 0.16), size(loud ? 0.97 : 0.99), SOFT],
          [t + 0.33, REST, EVEN],
        ]),
      ],
      [
        "crew-body",
        ...each((t, loud) =>
          loud
            ? [
                [t, REST],
                [t + 0.07, size(1.03, 0.965), LATE],
                [t + 0.24, size(0.995, 1.012), SOFT],
                [t + 0.5, REST, EVEN],
              ]
            : [],
        ),
      ],
      ["crew-wave-1", [0, 0], ...seen1],
      ["crew-wave-2", [0, 0], ...seen2],
      ["crew-grow-1", ...grows1],
      ["crew-grow-2", ...grows2],
      ["crew-lid", ...blink(1.5), ...blink(5.3, 1.4)],
      [
        "crew-look",
        [0.05, "rest"],
        [0.3, to(0, 3), LATE],
        [3.7, to(0, 3)],
        [4.5, to(0, 3)],
        [4.75, to(3.6, -1.6), LATE],
        [6, to(3.6, -1.6)],
        [6.25, "rest", LATE],
      ],
    ],
  };
}

/** Small, the ball has the room of a letter: it jumps where it stands, and not so high. */
const ON_THE_SPOT: Track = [
  "crew-hop",
  [0.7, REST],
  [0.91, to(0, -9), RISE],
  [1.12, REST, FALL],
  [2.95, REST],
  [3.27, to(0, -20), RISE],
  [3.59, REST, FALL],
  [5.75, REST],
  [5.96, to(0, -9), RISE],
  [6.17, REST, FALL],
];

export function phraseOf(who: Member, large = true): Phrase {
  const phrase = PHRASES[who];
  if (large || who !== "animator") return phrase;
  const own = phrase.tracks.filter(([part]) => part !== "crew-across" && part !== "crew-hop");
  return { ...phrase, tracks: [...own, ON_THE_SPOT] };
}

/** What he does between two pictures, while he is at work: small, and at the place where he stands. */
export type Small = "blink" | "look" | "stroke";

const BLINK: Phrase = {
  ...{ seconds: 0.3, rest: 0 },
  tracks: [
    ["crew-lid", ...blink(0)],
    ["crew-shell", ...blink(0)],
  ],
};

/** The eyes go down to the picture he stands on, from one side of it to the other. */
const DOWN: Phrase = {
  ...{ seconds: 2.4, rest: 0 },
  tracks: [
    [
      "crew-look",
      [0, "rest"],
      [0.2, to(-3, 4), LATE],
      [0.95, to(-3, 4)],
      [1.2, to(3, 4), LATE],
      [2.1, to(3, 4)],
      [2.4, "rest", LATE],
    ],
    ["crew-lid", ...blink(1.02)],
    ["crew-shell", ...blink(1.02)],
  ],
};

/** One stroke with what he works with. It leaves nothing behind: nothing new was made. */
const STROKES: Record<Member, Phrase> = {
  director: {
    ...{ seconds: 1.3, rest: 0 },
    tracks: [
      ["crew-clap", [0, REST], [0.7, turn(-11), SOFT], [0.85, turn(-11)], [0.94, REST, FALL]],
      ["crew-lid", ...blink(0.92)],
    ],
  },
  researcher: {
    ...{ seconds: 2, rest: 0 },
    tracks: [
      ["crew-glass", [0, REST], [0.5, to(-6, 3), SOFT], [1.4, to(6, 3), EVEN], [2, REST, SOFT]],
      ["crew-look", [0, "rest"], [0.2, to(-6, 4), LATE], [1.2, to(6, 4), EVEN], [2, "rest", LATE]],
    ],
  },
  scout: {
    ...{ seconds: 1.9, rest: 0 },
    tracks: [
      ["crew-point", [0, REST], [0.5, turn(-34), SOFT], [1.2, turn(-28), EVEN], [1.9, REST, SOFT]],
      ["crew-look", [0, "rest"], [0.2, to(-4, 0), LATE], [1.3, to(-4, 0)], [1.6, "rest", LATE]],
    ],
  },
  art: {
    ...{ seconds: 1.8, rest: 0 },
    tracks: [
      [
        "crew-lean",
        [0, REST],
        [0.45, turn(-9), SOFT],
        [1.05, turn(10), EVEN],
        [1.25, turn(8), EVEN],
        [1.8, REST, SOFT],
      ],
      ["crew-look", [0, "rest"], [0.25, to(-3, 3), LATE], [1, to(3, 3), EVEN], [1.7, "rest", LATE]],
    ],
  },
  animator: {
    ...{ seconds: 1.3, rest: 0 },
    tracks: [
      ["crew-hop", [0.36, REST], [0.52, to(0, -8), RISE], [0.68, REST, FALL]],
      [
        "crew-squash",
        [0, REST],
        [0.28, size(1.09, 0.9), SOFT],
        [0.38, size(0.96, 1.05), LATE],
        [0.52, REST, EVEN],
        [0.76, size(1.09, 0.9), LATE],
        [1, size(0.99, 1.01), SOFT],
        [1.3, REST, EVEN],
      ],
    ],
  },
  sound: {
    ...{ seconds: 1.2, rest: 0 },
    tracks: [
      [
        "crew-cone",
        ...[0, 0.6].flatMap((t): Pose[] => [
          [t, REST],
          [t + 0.06, size(1.14), LATE],
          [t + 0.2, size(0.98), SOFT],
          [t + 0.36, REST, EVEN],
        ]),
      ],
    ],
  },
  viewer: {
    ...{ seconds: 2.4, rest: 0 },
    tracks: [
      [
        "crew-look",
        [0, "rest"],
        [0.25, to(-7, 3), LATE],
        [1.8, to(7, 3), EVEN],
        [2.4, "rest", LATE],
      ],
    ],
  },
};

export const smallOf = (who: Member, what: Small): Phrase =>
  what === "blink" ? BLINK : what === "look" ? DOWN : STROKES[who];

/** The poses of one part as the browser takes them: each says how the next one is reached. */
export function framesOf([, ...poses]: Track, who: Member, seconds: number): Keyframe[] {
  const [x, y] = LOOKS[who];
  const frame = ([at, pose, _]: Pose, next: Pose | undefined): Keyframe => ({
    offset: Math.min(1, at / seconds),
    ...(typeof pose === "number"
      ? { opacity: pose }
      : { transform: pose === "rest" ? to(x, y) : pose }),
    easing: next?.[2] ?? "linear",
  });
  const [first] = poses;
  const last = poses.at(-1);
  if (!first || !last) return [];
  const all: Pose[] = [
    ...(first[0] > 0 ? [[0, first[1]] as Pose] : []),
    ...poses,
    ...(last[0] < seconds ? [[seconds, last[1]] as Pose] : []),
  ];
  return all.map((pose, i) => frame(pose, all[i + 1]));
}
