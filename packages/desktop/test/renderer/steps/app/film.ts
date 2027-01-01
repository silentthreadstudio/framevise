/**
 * An invented film, "Thirty Hours", about bread that takes its time: what the engine answers for
 * each of its steps. Its pictures are drawn here and its songs are two notes each, so no picture,
 * sound or name comes from anywhere else.
 */
import {
  type Decision,
  type Note,
  type RoomFile,
  RoomFilmResponse,
  type RoomFind,
  type RoomGate,
  type RoomTimeline,
  type Sheet,
  type Shown,
  type StepId,
} from "@framevise/spec";

type Put = Record<string, string | Uint8Array>;

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#8d8d8d"/>${body}</svg>`;

/** Three quick grey pictures, for a wide film and an upright one. */
export const baker = (w: number, h: number) => {
  const x = w / 2;
  const y = h * 0.62;
  return svg(
    w,
    h,
    `<rect y="${h * 0.8}" width="${w}" height="${h * 0.2}" fill="#5f5f5f"/><rect x="${w * 0.08}" y="${h * 0.12}" width="${w * 0.22}" height="${h * 0.36}" fill="#d9d9d9"/><circle cx="${x}" cy="${y - 250}" r="86" fill="#3a3a3a"/><path d="M${x - 170} ${h * 0.8}V${y - 60}q0-90 170-90t170 90V${h * 0.8}Z" fill="#474747"/><rect x="${x - 110}" y="${y - 40}" width="220" height="${h * 0.8 - y + 40}" fill="#c9c9c9"/><ellipse cx="${x}" cy="${h * 0.8}" rx="180" ry="46" fill="#efefef"/>`,
  );
};
export const dough = (w: number, h: number) =>
  svg(
    w,
    h,
    `<rect y="${h * 0.72}" width="${w}" height="${h * 0.28}" fill="#6a6a6a"/><path d="M${w * 0.14} ${h * 0.5}h${w * 0.72}l${-w * 0.1} ${h * 0.3}H${w * 0.24}Z" fill="#4b4b4b"/><ellipse cx="${w / 2}" cy="${h * 0.5}" rx="${w * 0.33}" ry="${h * 0.16}" fill="#ececec"/><circle cx="${w * 0.42}" cy="${h * 0.44}" r="${w * 0.02}" fill="#bdbdbd"/><circle cx="${w * 0.56}" cy="${h * 0.41}" r="${w * 0.03}" fill="#bdbdbd"/>`,
  );
export const street = (w: number, h: number) =>
  svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="#3c3c3c"/>${[0, 1, 2, 3].map((i) => `<rect x="${(w / 4) * i + 12}" y="${h * (0.2 + (i % 2) * 0.08)}" width="${w / 4 - 24}" height="${h}" fill="#565656"/><rect x="${(w / 4) * i + w / 14}" y="${h * 0.4}" width="${w / 9}" height="${h * 0.1}" fill="${i === 2 ? "#f4f4f4" : "#474747"}"/>`).join("")}<rect y="${h * 0.86}" width="${w}" height="${h * 0.14}" fill="#2c2c2c"/>`,
  );

/** Two notes that take turns, as a WAV file. */
function song(low: number, high: number, seconds: number): Uint8Array {
  const rate = 8_000;
  const data = new Uint8Array(44 + rate * seconds);
  const view = new DataView(data.buffer);
  const word = (at: number, text: string) => data.set(new TextEncoder().encode(text), at);
  word(0, "RIFF");
  view.setUint32(4, data.length - 8, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  word(36, "data");
  view.setUint32(40, rate * seconds, true);
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate;
    data[44 + i] = 128 + 40 * Math.sin(2 * Math.PI * t * (t % 1 < 0.5 ? low : high));
  }
  return data;
}

const sizeOf = (path: string, wide: boolean) =>
  /\.svg$/.test(path) ? (wide ? { w: 1280, h: 720 } : { w: 720, h: 1280 }) : {};
const kinds: [RegExp, RoomFile["kind"]][] = [
  [/\.svg$/, "image"],
  [/\.wav$/, "audio"],
  [/\.md$/, "document"],
];

interface Step {
  step: StepId;
  sheet: Sheet;
  files?: Put;
  round?: number;
  decision?: Decision;
  /** Decisions of the rounds before. */
  before?: Decision[];
  notes?: Note[];
  tall?: boolean;
  /** The sheet of the round before. */
  earlier?: Sheet;
}

export interface Film {
  slug: string;
  title: string;
  answer: RoomFilmResponse;
  files: Put;
  /** What is made meanwhile: the room shows it when it is told to. */
  next?: Pick<RoomGate, "submission" | "options">;
  /** The sound and the small pictures of its videos. */
  timelines?: Record<string, RoomTimeline>;
  /** The team does what a scenario says. */
  turn?(what: unknown): void;
}

const at = "2026-12-20T19:42:10.000Z";

export function film(slug: string, title: string, steps: Step[], next?: Step): Film {
  const files: Put = {};
  if (next) {
    const made = film(slug, title, [next]);
    const rest = film(slug, title, steps);
    const [gate] = made.answer.gates;
    const { submission, options } = gate ?? {};
    rest.answer.stage = next.step;
    return {
      ...rest,
      files: { ...rest.files, ...made.files },
      next: { ...(submission ? { submission } : {}), ...(options ? { options } : {}) },
    };
  }
  const gates = steps.map(
    ({ step, sheet, files: own = {}, round = 1, decision, tall, earlier }) => {
      const folder = `shown/${step}/${round}/`;
      for (const [path, data] of Object.entries(own)) files[folder + path] = data;
      const path = (one: string | undefined) => (one ? { file: folder + one } : {});
      const shown: Shown = {
        round,
        sheet: {
          ...sheet,
          ...(sheet.page ? { page: folder + sheet.page } : {}),
          ...(sheet.answers
            ? { answers: sheet.answers.map((one) => ({ ...one, ...path(one.file) })) }
            : {}),
          ...(sheet.pictures
            ? { pictures: sheet.pictures.map((one) => ({ ...one, ...path(one.file) })) }
            : {}),
          ...(sheet.rows
            ? {
                rows: sheet.rows.map((row) => ({
                  ...{ ...row, ...path(row.file) },
                  ...(row.others
                    ? { others: row.others.map((one) => ({ ...one, ...path(one.file) })) }
                    : {}),
                })),
              }
            : {}),
          ...(sheet.found
            ? { found: sheet.found.map((one) => ({ ...one, ...path(one.file) })) }
            : {}),
        },
        media: Object.keys(own).map((path) => ({
          path: folder + path,
          ...sizeOf(path, !tall),
          ...(/\.wav$/.test(path) ? { seconds: 24, sound: true } : {}),
        })),
      };
      const gate_id = `${slug}.${step}`;
      const brought = decision?.brought;
      return {
        gate: decision
          ? { gate_id, stage: step, status: "decided", decision }
          : { gate_id, stage: step, status: "pending" },
        ...(sheet.answers
          ? { options: sheet.answers.map(({ id, title }) => ({ id, line: title })) }
          : {}),
        submission: {
          files: Object.entries(own).map(([path, data]) => ({
            path: folder + path,
            kind: kinds.find(([test]) => test.test(path))?.[1] ?? "other",
            bytes: data.length,
          })),
          truncated: false,
          ...(brought ? {} : { shown }),
        },
        ...(earlier
          ? {
              earlier: [
                {
                  files: [],
                  truncated: false,
                  shown: { round: round - 1, sheet: earlier, media: [] },
                },
              ],
            }
          : {}),
      } satisfies RoomGate;
    },
  );
  const decisions = steps.flatMap(({ step, before = [], decision }) =>
    [...before, ...(decision ? [decision] : [])].map((one) => ({
      gate_id: `${slug}.${step}`,
      decision: one,
    })),
  );
  const answer = RoomFilmResponse.parse({
    film: slug,
    mode: "film",
    stage: steps.findLast(({ decision }) => decision?.verdict !== "approve")?.step ?? "looks",
    gates,
    decisions,
    notes: steps.flatMap(({ notes = [] }) => notes),
    jobs: [],
    steps: true,
    // Nobody listens to the one whose conversation was closed.
    work: {
      ...(slug === "asked" ? { director: "away", away: true } : { director: "working" }),
      idea: IDEA,
      ...{ helpers: [], files: [] },
    },
  });
  return { slug, title, answer, files };
}

const pictures = (w: number, h: number): Put => ({
  "a.svg": baker(w, h),
  "b.svg": dough(w, h),
  "c.svg": street(w, h),
});

const readings: Sheet = {
  say: "Your bakery lets its bread rest for thirty hours, and nobody who buys it knows. The video can be told by three different people. **Each one makes another film.**",
  title: "Thirty Hours",
  format: "16x9",
  answers: [
    {
      id: "baker",
      title: "The baker",
      line: "She starts on Friday so that you can eat on Sunday. We understand that waiting is her work.",
      file: "a.svg",
    },
    {
      id: "dough",
      title: "The dough",
      line: "It sleeps, grows and complains about being woken. We understand that the bread is alive.",
      file: "b.svg",
    },
    {
      id: "street",
      title: "The street",
      line: "One window is lit all night. In the morning everybody smells why.",
      file: "c.svg",
    },
  ],
};

const names = ["Beginning", "Middle", "End"];
const sketches = names.map((title, i) => ({ title, file: `${"abc"[i]}.svg` }));
const clear: Sheet = {
  title: "The loaf that takes thirty hours",
  format: "16x9",
  say: "A baker starts a loaf on Friday night, so that a stranger can eat it on Sunday.",
  pictures: sketches,
  rows: [
    { name: "Length", value: "60 seconds" },
    { name: "Shape", value: "Wide" },
    {
      ...{ name: "Voice", value: "Calm", file: "calm.wav" },
      others: [{ value: "Curious", file: "curious.wav" }, { value: "Dry" }],
    },
    {
      ...{ name: "Sound", value: "Quiet", file: "quiet.wav" },
      others: [{ value: "Music", file: "music.wav" }, { value: "No sound" }],
    },
    { name: "Language", value: "English", others: [{ value: "Spanish" }] },
  ],
  ask: "How should it end?",
  answers: [
    { id: "crumbs", title: "Only crumbs are left", suggested: true },
    { id: "oven", title: "The next loaf goes in" },
  ],
};
const voices: Put = {
  "calm.wav": song(110, 131, 4),
  "curious.wav": song(196, 262, 4),
  "quiet.wav": song(82, 98, 4),
  "music.wav": song(220, 330, 4),
};
const IDEA = "A video about why good bread takes thirty hours.";

const inWords: Sheet = {
  title: "Thirty Hours",
  format: "9x16",
  say: `A baker starts a loaf on Friday night so that a stranger can eat it on Sunday morning.

**Who tells it:** the baker, to people who walk past her window every day.

**What they understand:** the bread is not expensive. It is thirty hours long.

**Clear in the first seconds:** it is night, and somebody is already at work.

**My guesses:** 40 seconds, because it will play on a phone. No voice: the dough is louder than we think.`,
};

const LONG =
  "She starts on Friday evening, when the last customer has gone and the street is still warm, and she does not speak for the first ten seconds, because the dough has to be heard: it sighs when it is folded, it sticks to the table, it pulls back. Then the clock over the door becomes the second voice of the film, and every time it strikes, the dough has grown into another corner of the picture, until there is no kitchen left and we are inside it. We come out on Sunday morning, through the crust, into a hand that has never seen the kitchen, and only then does she say her one sentence.";

const longWords: Sheet = {
  say: Array.from(
    { length: 9 },
    (_, i) =>
      `${i % 3 === 0 ? `### Part ${i / 3 + 1}\n\n` : ""}${LONG} An address that does not end: https://example.org/a/very/long/path/that-goes-on/${"and-on-".repeat(12)}end`,
  ).join("\n\n"),
};

const ways: Sheet = {
  say: "I looked at how bread is shown elsewhere: almost always hands, flour and golden light. **Nobody shows the waiting.** All three ways below start there. I would take the first one.",
  ask: "Which way do we tell it?",
  answers: [
    {
      id: "clock",
      title: "The clock with no hands",
      line: "The oven window is a clock. The dough rises behind it like a slow moon, and the thirty hours pass in thirty seconds. Everything else in the kitchen stands still. At the end the door opens and the light falls on the street.",
    },
    {
      id: "sleep",
      title: "Do not wake it",
      line: "A whole street whispers, because something is asleep in the bakery. The bus rolls by without its engine, a dog walks on its toes. We only learn on Sunday who was sleeping.",
      weak: "I have one photograph of a real street, a small one.",
    },
    {
      id: "receipt",
      title: "The receipt",
      line: "A till prints a receipt that does not stop: one line for every hour. It runs out of the shop and down the street, and the last line is the price.",
    },
  ],
  found: [
    {
      title: "Night Shift",
      line: "Slow, two notes that answer each other. It has a rest at 0:12, where the door could open.",
      file: "night-shift.wav",
      source: "https://songs.example.org/night-shift",
      licence: "CC BY 4.0",
    },
    {
      title: "First Tram",
      line: "Lighter and quicker. Better for the whispering street.",
      file: "first-tram.wav",
      source: "https://www.example.com/music/first-tram",
    },
    {
      title: "Geist",
      line: "Plain and wide open, like a shop sign that does not want to sell.",
      file: "sans.woff2",
      source: "https://fonts.example.org/geist",
      licence: "OFL 1.1",
    },
    {
      title: "Geist Mono",
      line: "Every letter is as wide as the next: the letters of a till.",
      file: "mono.woff2",
      source: "https://fonts.example.org/geist-mono",
      licence: "OFL 1.1",
    },
    {
      title: "The street at four in the morning",
      line: "One lit window. It says the whole film in one picture.",
      file: "street.svg",
      source: "https://pictures.example.org/street-at-four",
      licence: "CC0",
    },
    {
      title: "The bowl",
      line: "How full it is after twelve hours.",
      file: "bowl.svg",
      source: "https://pictures.example.org/bowl",
      licence: "Yours",
    },
    {
      title: "Cold dough rises about eight times slower",
      line: "At 4 °C instead of 24 °C. That is why thirty hours are possible at all, and why it tastes of more.",
      source: "https://science.example.org/articles/cold-dough",
    },
  ],
};

const found = (sans: Uint8Array, mono: Uint8Array): Put => ({
  "night-shift.wav": song(110, 165, 24),
  "first-tram.wav": song(220, 330, 24),
  "sans.woff2": sans,
  "mono.woff2": mono,
  "street.svg": street(1280, 720),
  "bowl.svg": dough(1280, 720),
});

const HEAD =
  "| Seconds | Moment | We see | Why it happens, and what it becomes | We hear |\n|---|---|---|---|---|";
const rows = [
  "| 0-3 | One lit window | A dark street, straight from the front. One window is lit. In it, a round shadow that is slightly too big | it is the only light, so we go there | a tram, far away |",
  "| 3-6 | The door | We are at the glass. A hand turns the sign to **Closed** and goes on working | the shop is shut, so the work can start | the sign on the glass, one click |",
  "| 6-9 | The first fold | Two hands fold the dough once. It pulls back, as if it did not want to | she lets go, so it has to rest | dough on wood, a sigh |",
  "| 9-13 | It sleeps | The bowl, near. A cloth is laid over it. The light goes out, and the oven window stays: a circle | the room is dark, so the circle becomes our clock | **the song starts**, two notes |",
  "| 13-17 | Friday becomes Saturday | The dough rises behind the round glass like a slow moon. Behind it the street gets light and dark again | time passes on both sides of the glass, so we feel how long it is | the two notes, nearer |",
  "| 17-20 | Somebody knocks | A nose on the shop window, a child. It looks at the bowl. The bowl does nothing | nothing happens, so the child sits down | a knock, no answer |",
  "| 20-24 | Waiting together | The child has a chair now. The baker has one too. Both look at the bowl | they wait for the same thing, so nobody has to explain it | breathing, a chair |",
  "| 24-27 | Too early | The child lifts the cloth. The dough sinks a little. The cloth is put back very slowly | it was touched, so it needs one more hour | the song holds its breath |",
  "| 27-31 | The oven | The moon goes into the fire. The round window turns from white to orange, and the orange falls on two faces | it has rested, so it can go in | a deep door, fire |",
  "| 31-34 | The crust | Very near: the crust breaks open along the cut, and light comes out of it | it grows for the last time, so it opens | **the song stops.** Crackling |",
  "| 34-38 | Sunday | The street, as in the first second. Now all windows are lit, and people stand in front of one | they smelled it, so they came | bells, steps, the song again |",
  "| 38-40 | The price | A hand gives a coin and takes the loaf. On the paper bag: *Thirty Hours* | we know now what it paid for | the bag, a small bell |",
];
const planPage = (some: string[]) => `# Film Plan: The clock with no hands

**In one line:** a street waits two nights for a loaf, and we wait with it.
**The big moment (31):** the crust opens in silence.

${HEAD}
${some.join("\n")}

## Words on screen

- On the door: "Closed".
- On the bag: "Thirty Hours".

## Sound

One song of two notes. One silence, 31 to 34. No voice.

## Doubts, biggest first

1. **Does the round window read as a clock?** Test: 9 to 17, grey, no kitchen.
2. **Is a crust loud enough to carry a silence?** Test: only that sound.
`;

const plan: Sheet = {
  say: "Forty seconds. A street waits two nights for a loaf, and we wait with it. The oven window is our clock, a child waits with us, and the crust opens in silence.",
  ask: "Is this the film?",
  weak: "Second 20 to 24: nothing happens there on purpose. It may be one second too long.",
  page: "plan.md",
};

const longCell = `${LONG} **Then nothing.**`;
const longPlan = `${HEAD}\n${rows
  .slice(0, 3)
  .map((row, i) =>
    i === 1
      ? `| 3-6 | The door that nobody has opened since the summer before last | ${longCell} | ${longCell} | a sign |`
      : row,
  )
  .join("\n")}\n`;

const yes = (more: Partial<Decision>): Decision => ({ verdict: "approve", at, ...more });
const note = (id: string, text: string, where: Note["where"], reply?: string): Note => ({
  id,
  kind: "text",
  where,
  text,
  state: reply ? "ready" : "open",
  ...(reply ? { reply } : {}),
});

/** A film whose table fills: two songs, a clip's picture, a test because of it, and a closed door. */
/** Upright sketches of three films, with what they grew from and as many words as there may be. */
function waysTall(before: Step): Film {
  const from = ["window", "dough"];
  const weak = "One photograph of a real street, and none of a dog at night.";
  const answers = (ways.answers ?? []).map((one, i) => ({
    ...{ ...one, from, weak },
    file: ["a.svg", "b.svg", "c.svg"][i],
  }));
  const table = looking("ways-tall", before);
  const one = film("ways-tall", "Thirty Hours", [
    { ...before, sheet: { ...before.sheet, format: "9x16" }, decision: yes({ from: "app" }) },
    {
      step: "explore",
      sheet: { say: ways.say, ask: ways.ask, answers },
      files: pictures(720, 1280),
      tall: true,
    },
  ]);
  return {
    ...one,
    files: { ...table.files, ...one.files },
    answer: { ...one.answer, table: table.answer.table },
  };
}

function looking(slug: string, before: Step): Film {
  const one = film(slug, "Thirty Hours", [before]);
  const files: Put = {
    "finds/window.svg": street(1280, 720),
    "finds/dough.svg": dough(720, 1280),
    "finds/night-shift.wav": song(110, 165, 24),
    "finds/first-tram.wav": song(220, 330, 24),
  };
  const find = (id: string, find: RoomFind["find"]): RoomFind => {
    const seen = find.file?.endsWith(".svg") ? sizeOf(find.file, id === "window") : {};
    return {
      ...{ id, find, at },
      media: find.file
        ? [
            {
              path: find.file,
              ...seen,
              ...(find.kind === "song" ? { seconds: 24, sound: true } : {}),
            },
          ]
        : [],
      first: { kind: find.kind, files: find.file ? 1 : 0, ...seen },
    };
  };
  const who = "fv-scout";
  return {
    ...one,
    files: { ...one.files, ...files },
    answer: {
      ...one.answer,
      stage: "explore",
      table: {
        look: "How waiting becomes visible",
        finds: [
          find("window", {
            ...{ kind: "inspiration", title: "One lit window", who, file: "finds/window.svg" },
            ...{ line: "The light says that somebody waits.", by: "An invented studio" },
            ...{ source: "https://www.example.org/window", licence: "Only to look at" },
          }),
          find("night-shift", {
            ...{ kind: "song", title: "Night Shift", file: "finds/night-shift.wav" },
            ...{ who: "fv-sound-maker", use: [4, 14] },
          }),
          find("first-tram", {
            ...{ kind: "song", title: "First Tram", file: "finds/first-tram.wav" },
            who: "fv-sound-maker",
          }),
          find("dough-light", {
            ...{ kind: "test", title: "The light on our dough", file: "finds/dough.svg" },
            ...{ who: "fv-animator", from: "window" },
          }),
          find("eight", { kind: "fact", title: "8 times", line: "slower does cold dough rise" }),
          find("clock", {
            ...{ kind: "inspiration", title: "The clock film", who },
            failed: "The site refused us.",
          }),
        ],
      },
      work: {
        ...{ director: "working", idea: IDEA, files: [] },
        helpers: [
          {
            ...{ id: "c1", agent: "scout", since: at },
            task: "Looks for one more like the window",
            ...{ state: "working", brings: "inspiration", from: "window" },
          },
        ],
      },
    },
  };
}

/** A film that has only its idea, and what the Director saved so far. */
function begun(slug: string, saved: Put): Film {
  const one = film(slug, "New film", []);
  const files = Object.fromEntries(
    Object.entries(saved).map(([name, data]) => [`tried/${name}`, data]),
  );
  const made = Object.entries(files).map(([path, data], i) => ({
    ...{ path, kind: "image" as const, bytes: data.length },
    at: new Date(Date.parse(at) + i * 1_000).toISOString(),
  }));
  return {
    ...one,
    files,
    answer: {
      ...one.answer,
      stage: "intent",
      work: { director: "working", idea: IDEA, helpers: [], files: made.reverse() },
    },
  };
}

/** Every film of the room, with the fonts its samples are written in. */
export function films(sans: Uint8Array = new Uint8Array(1), mono = sans): Film[] {
  const threeWide = { step: "intent", sheet: readings, files: pictures(1280, 720) } as const;
  const inApp = yes({
    from: "app",
    pick: "dough",
    options: [
      { id: "baker", line: "The baker" },
      { id: "dough", line: "The dough" },
      { id: "street", line: "The street" },
    ],
    note: "The dough. But let the baker have the last word.",
  });
  const inChat = yes({ from: "chat", pick: "clock", note: "yeah the clock one, that's it" });
  const waysStep = { step: "explore", sheet: ways, files: found(sans, mono) } as const;
  const twelve = { "plan.md": planPage(rows) };
  return [
    film("three", "Thirty Hours", [threeWide]),
    film("three-tall", "Thirty Hours, upright", [
      {
        ...threeWide,
        sheet: { ...readings, format: "9x16" },
        files: pictures(720, 1280),
        tall: true,
      },
    ]),
    film("clear", "The loaf that takes thirty hours", [
      { step: "intent", sheet: clear, files: { ...pictures(1280, 720), ...voices } },
    ]),
    // His note was heard: shorter, and for phones.
    film("clear-again", "The loaf that takes thirty hours", [
      {
        step: "intent",
        round: 2,
        sheet: {
          ...clear,
          format: "9x16",
          rows: (clear.rows ?? []).map((row) =>
            row.name === "Length"
              ? { ...row, value: "30 seconds" }
              : row.name === "Shape"
                ? { ...row, value: "Tall" }
                : row,
          ),
          ask: undefined,
          answers: undefined,
        },
        earlier: clear,
        files: { ...pictures(720, 1280), ...voices },
        tall: true,
        before: [
          {
            ...{ verdict: "changes", at, from: "app" },
            note: "Make it tall, for phones. 30 seconds is enough.",
          },
        ],
      },
    ]),
    // One sketch and one voice are not made yet, and there are more pictures than fit.
    film("clear-gaps", "The loaf that takes thirty hours", [
      {
        step: "intent",
        sheet: {
          ...clear,
          pictures: [
            ...sketches.slice(0, 2),
            { title: "End", file: "late.svg" },
            ...["The window", "The bowl", "The street at four"].map((title, i) => ({
              ...{ title, file: `${"cba"[i]}.svg` },
            })),
          ],
          rows: (clear.rows ?? []).map((row) =>
            row.name === "Voice" ? { ...row, file: "late.wav" } : row,
          ),
        },
        files: { ...pictures(1280, 720), "quiet.wav": song(82, 98, 4) },
      },
    ]),
    film("clear-one", "The loaf that takes thirty hours", [
      {
        step: "intent",
        sheet: { ...clear, pictures: sketches.slice(0, 1), ask: undefined, answers: undefined },
        files: { "a.svg": baker(1280, 720) },
      },
    ]),
    begun("begun", {}),
    begun("begun-drawn", { "beginning.svg": baker(1280, 720), "middle.svg": dough(1280, 720) }),
    film("words", "Thirty Hours", [{ step: "intent", sheet: inWords }]),
    film("long", "A film whose name is much longer than any bar has room for, and then some", [
      { step: "intent", sheet: longWords, decision: yes({ from: "app", note: LONG }) },
      {
        step: "explore",
        sheet: {
          say: longWords.say,
          answers: (ways.answers ?? []).map((one, i) => ({
            ...one,
            title:
              i === 1 ? "Do not wake it, whatever happens in the street this night" : one.title,
            line: i === 1 ? `${LONG} ${LONG}` : one.line,
          })),
        },
        decision: yes({ from: "chat", note: "ok" }),
      },
      { step: "plan", sheet: { ...plan, say: longWords.say }, files: { "plan.md": longPlan } },
    ]),
    film("ways", "Thirty Hours", [{ ...threeWide, decision: inApp }, waysStep]),
    waysTall(threeWide),
    looking("looking", { ...threeWide, decision: inApp }),
    film("plan", "Thirty Hours", [
      { ...threeWide, decision: inApp },
      { ...waysStep, decision: inChat },
      { step: "plan", sheet: plan, files: twelve },
    ]),
    film(
      "making",
      "Thirty Hours",
      [
        { ...threeWide, decision: inApp },
        { ...waysStep, decision: inChat },
      ],
      { step: "plan", sheet: plan, files: twelve },
    ),
    film("again", "Thirty Hours", [
      {
        step: "intent",
        sheet: { say: "" },
        decision: yes({
          from: "chat",
          brought: true,
          note: "I have the whole text already, take it as it is",
        }),
        files: { "intent.md": `# Intent\n\n${inWords.say}\n` },
      },
      { ...waysStep, decision: inChat },
      {
        step: "plan",
        sheet: {
          ...plan,
          say: "The wait is shorter, and the child comes in earlier. The end is as you had it.",
        },
        files: twelve,
        round: 2,
        before: [
          {
            verdict: "changes",
            at,
            from: "app",
            note: "The middle is slow. Get the child in earlier.",
          },
        ],
        notes: [
          note(
            "n-1",
            "Too long. I am asleep before the dough is.",
            { at: { step: "plan", round: 1, row: 7 } },
            "Four seconds now, it was six.",
          ),
          note("n-2", "Keep this exactly.", { at: { step: "plan", round: 1, row: 10 } }),
        ],
      },
    ]),
    film("asked", "Thirty Hours", [
      { ...threeWide, decision: inApp },
      { ...waysStep, decision: inChat },
      {
        step: "plan",
        sheet: plan,
        files: twelve,
        decision: {
          verdict: "changes",
          at,
          from: "app",
          note: "The middle is slow. Get the child in earlier.",
        },
        notes: [
          note("n-1", "Too long. I am asleep before the dough is.", {
            at: { step: "plan", round: 1, row: 7 },
          }),
          note("n-2", "Keep this exactly.", { at: { step: "plan", round: 1, row: 10 } }),
        ],
      },
    ]),
  ];
}
