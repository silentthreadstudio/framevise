/**
 * The invented film "Thirty Hours" taken through its steps by the real engine: the Director's side
 * by its commands, and the yes of the steps that are not looked at here by the app's own door.
 * Usage: bun real-films.ts <what> <root>
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { connect } from "@framevise/engine/client";
import type { RoomDecideRequest, RoomNoteRequest, Sheet, StepId } from "@framevise/spec";
import { type Clip, clip, picture } from "./clips.ts";
import { films as invented } from "./film.ts";

const [what = "", root = ""] = process.argv.slice(2);
const home = join(root, "home");
const work = join(root, "work");
mkdirSync(work, { recursive: true });
const engine = await connect({ home });
const page = () => {
  const lock = JSON.parse(readFileSync(join(home, "engine.lock"), "utf8")) as { page: number };
  const token = readFileSync(join(home, "page.token"), "utf8").trim();
  return { port: lock.page, token };
};

const sheetOf = (
  film: string,
  step: StepId,
): { sheet: Sheet; files: Record<string, string | Uint8Array> } => {
  const one = invented().find(({ slug }) => slug === film);
  const row = one?.answer.gates.find(({ gate }) => gate.stage === step);
  if (!one || !row?.submission?.shown) throw new Error(`no ${film} ${step}`);
  // Where the Director has them, not where the engine keeps its copies.
  const own = (text: string) => text.replaceAll(`shown/${step}/1/`, "made/");
  return {
    sheet: JSON.parse(own(JSON.stringify(row.submission.shown.sheet))),
    files: Object.fromEntries(
      Object.entries(one.files)
        .filter(([path]) => path.startsWith(`shown/${step}/`))
        .map(([path, data]) => [own(path), data]),
    ),
  };
};

const SKETCH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><circle cx="80" cy="45" r="30"/></svg>';
const MOMENTS = [
  { title: "The street", see: "One lit window in a dark street.", seconds: 10 },
  { title: "It sleeps", see: "The dough under a cloth, and nothing moves.", seconds: 20 },
  {
    title: "The crust opens",
    see: "The oven window, full of light.",
    seconds: 12,
    big: true as const,
  },
].map((one, i) => ({ ...one, file: `tried/plan-${i + 1}.svg` }));
const PLAN: Sheet = {
  say: "A street waits two nights for a loaf, and the crust opens in silence.",
  rows: [{ name: "Length", value: "42 seconds" }],
  moments: MOMENTS,
};

function film(slug: string) {
  const dir = join(work, slug);
  const put = (path: string, data: string | Uint8Array) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  };
  const show = async (step: StepId, sheet: Sheet) => {
    const came: NonNullable<Sheet["came"]> = [];
    for (;;) {
      put(`show/${step}.json`, JSON.stringify(came.length > 0 ? { ...sheet, came } : sheet));
      try {
        return await engine.stepShow({ film: dir, step });
      } catch (error) {
        // What he wrote needs an answer, and the refusal names it: the Director writes it then.
        const owed = [...String(error).matchAll(/"note": "([\w-]+)"/g)].flatMap(([, note]) =>
          note && !came.some((one) => one.note === note) ? [note] : [],
        );
        if (owed.length === 0) throw error;
        // "Done" is refused of the same file as before: the film is written anew, with an empty box.
        if (sheet.file) appendFileSync(join(dir, sheet.file), "\0\0\0\x08free");
        const at = step === "cut" ? { at: { time: 8.1 } } : {};
        came.push(...owed.map((note) => ({ note, done: true, what: "It is softer now.", ...at })));
      }
    }
  };
  /** What the app would send. */
  const send = async (path: string, body: object) => {
    const { port, token } = page();
    const url = `http://127.0.0.1:${port}/room/v0/${path}?token=${token}`;
    const reply = await fetch(url, { method: "POST", body: JSON.stringify(body) });
    if (!reply.ok) throw new Error(`${path}: ${await reply.text()}`);
  };
  const decide = (step: StepId, body: RoomDecideRequest) =>
    send(`gates/${slug}.${step}/decide`, body);
  /** Shows a step as the stand-in's film has it. */
  const invent = async (step: StepId, over: Partial<Sheet> = {}) => {
    const { sheet, files } = sheetOf("plan", step);
    for (const [path, data] of Object.entries(files)) put(path, data);
    const { found: _, ...rest } = sheet;
    await show(step, { ...rest, ...over });
  };
  const toPlan = async (title: string, format: Sheet["format"]) => {
    await invent("intent", { title, ...(format ? { format } : {}) });
    await decide("intent", { verdict: "approve", pick: "dough" });
    await invent("explore");
    await decide("explore", { verdict: "approve", pick: "clock" });
    for (const { file } of MOMENTS) put(file, SKETCH);
    await show("plan", PLAN);
  };
  return {
    dir,
    put,
    note: (body: Omit<RoomNoteRequest, "film">) => send("notes", { film: slug, ...body }),
    show,
    decide,
    invent,
    begin: (after?: string) =>
      engine.newFilm({ slug, root: work, ...(after ? { after } : {}) }).then(() => {}),
    /** To the first step that is watched. */
    toLooks: async (title: string, format: Sheet["format"]) => {
      await toPlan(title, format);
      await decide("plan", { verdict: "approve" });
    },
    toPlan,
    clip: (path: string, of: Clip) => clip(join(dir, path), of),
  };
}

const WARM: Clip["tint"] = [1, 0.74, 0.48];
const COLD: Clip["tint"] = [0.72, 0.86, 1];
const LIGHTS = [
  ["warm", WARM],
  ["cold", COLD],
  ["grey", [1, 1, 1] as Clip["tint"]],
] as const;
const answer = (id: string, title: string, line: string, file: string) => ({
  ...{ id, title, line },
  file,
});
const LOOKS = [
  answer("warm", "Oven light", "All light comes from the oven. The street stays black.", ""),
  answer("cold", "Four in the morning", "Blue from the street, and one warm spot: the bread.", ""),
  answer("grey", "Flour", "No colour at all until the crust opens.", ""),
];
const looks = (ext: string, more: Partial<Sheet> = {}): Sheet => ({
  say: "The same seconds three times, only the light is another. I would take **Oven light**: it is the only one where one waits for the door.",
  answers: LOOKS.map((one) => ({ ...one, file: `tests/${one.id}.${ext}` })),
  ...more,
});
const moment = (more: Partial<Sheet> = {}): Sheet => ({
  title: "The crust opens",
  say: "You should smell the bread.",
  weak: "Is the light too white in the second one?",
  answers: [
    answer(
      "cut",
      "At once",
      "Dark, dark, dark, and then all of it in one picture.",
      "tests/cut.mp4",
    ),
    answer(
      "slow",
      "Like a sunrise",
      "Two seconds of light, and we see it coming.",
      "tests/slow.mp4",
    ),
  ],
  ...more,
});
const cut = (more: Partial<Sheet> = {}): Sheet => ({
  say: "The whole film, with its song. The silence is at 0:08, when the crust opens.",
  file: "film/film.mp4",
  weak: "Second 4 to 6: the dough rises, and nothing else happens.",
  ...more,
});

const COLOURS = [
  ["#1d1410", "#ff9a3c", "#f5dcc0"],
  ["#0d1522", "#7fa8d8", "#e8eef5", "#ff9a3c"],
  ["#161616", "#7d7d7d", "#f2f2f2"],
];
const FONTS = ["Georgia", "Helvetica", "Courier"];
/** Three looks with their letters and colours, still to be chosen. */
async function told(slug: string, title: string, w: number, h: number) {
  const one = film(slug);
  await one.begin();
  await one.toLooks(title, w > h ? "16x9" : "9x16");
  for (const [i, [id, tint]] of LIGHTS.entries()) {
    const light: Clip["light"] = [1.5, 0.4];
    const notes = i === 0 ? { notes: [110, 165] as [number, number] } : {};
    one.clip(`tests/${id}.mp4`, { w, h, seconds: 6, light, tint, ...notes });
    const [ground, , ink] = COLOURS[i] as string[];
    one.put(
      `tests/${id}-letters.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="${ground}"/>` +
        `<text x="400" y="255" font-family="${FONTS[i]}" font-size="150" text-anchor="middle" fill="${ink}">Bread</text></svg>`,
    );
  }
  const { answers = [] } = looks("mp4");
  await one.show("looks", {
    say: "The same seconds, three ways. Click the one you like.",
    answers: answers.map((answer, i) => ({
      ...answer,
      colours: COLOURS[i],
      letters: `tests/${answer.id}-letters.svg`,
      ...(i === 1 ? { suggested: true as const } : {}),
    })),
  });
}

/** Two looks and the big moment in one, still to be chosen. */
async function upright(slug: string, title: string, w: number, h: number) {
  const one = film(slug);
  await one.begin();
  await one.toLooks(title, w === h ? "1x1" : w > h ? "16x9" : "9x16");
  for (const [id, tint] of [
    ["warm", WARM],
    ["cold", COLD],
  ] as const) {
    const notes = id === "warm" ? ([110, 165] as [number, number]) : undefined;
    one.clip(`tests/${id}.mp4`, {
      ...{ w, h, seconds: 3, light: [1.5, 0.4] as [number, number], tint },
      ...(notes ? { notes } : {}),
    });
  }
  const { answers = [] } = looks("mp4");
  await one.show("looks", looks("mp4", { answers: answers.slice(0, 2), alsoMoment: true }));
  return one;
}

const FILM = { seconds: 12, tint: WARM, notes: [110, 165] as [number, number], full: 24 };

const ASKED = [
  { time: 2, what: "Show the street longer", done: true },
  { time: 8.1, what: "Softer light on the crust", done: true },
  { time: 10, what: "A louder ending", done: false, why: "Louder sounded like an alarm." },
];
const CREDIT = "A Night at the Oven, an invented song, CC BY 4.0";

const make: Record<string, () => Promise<unknown>> = {
  // A film whose first step waits, and one at its table.
  words: async () => {
    const one = film("words");
    await one.begin();
    await one.invent("intent");
    const plan = film("table");
    await plan.begin();
    await plan.toPlan("Thirty Hours, its plan", "16x9");
  },
  // Three looks as pictures, still to be chosen.
  looks: async () => {
    const one = film("looks");
    await one.begin();
    await one.toLooks("Thirty Hours, its look", "16x9");
    for (const [id, tint] of LIGHTS) {
      const from = `tests/${id}.mp4`;
      one.clip(from, { w: 1280, h: 720, seconds: 3, light: [1, 0.5], tint });
      picture(join(one.dir, `tests/${id}.png`), join(one.dir, from), 2.5);
    }
    await one.show("looks", looks("png"));
  },
  // The same, moving, and then the big moment: two clips of another length, end and song.
  moment: async () => {
    const one = film("hours");
    await one.begin();
    await one.toLooks("Thirty Hours", "16x9");
    const size = { w: 1280, h: 720, tint: WARM };
    for (const [id, tint] of LIGHTS) {
      one.clip(`tests/${id}.mp4`, { ...size, tint, seconds: 3, light: [1.5, 0.5] });
    }
    await one.show("looks", looks("mp4"));
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.clip("tests/cut.mp4", { ...size, seconds: 5, light: [3, 0], notes: [110, 165] });
    one.clip("tests/slow.mp4", {
      ...{ ...size, seconds: 6, fps: 60 },
      ...{ light: [2.5, 2] as [number, number], notes: [220, 330] as [number, number] },
    });
    await one.show("moment", moment());
  },
  "moment-one": async () => {
    const one = await upright("moment-one", "Bread", 720, 1280);
    await one.decide("looks", { verdict: "changes", note: "The moment by itself, please." });
    await one.show("looks", looks("mp4", { answers: looks("mp4").answers?.slice(0, 2) }));
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    const { answers = [] } = moment();
    await one.show(
      "moment",
      moment({ answers: [{ ...answers[0], file: "tests/warm.mp4" }] as never }),
    );
  },
  "look-tall": () => told("look-tall", "Bread", 720, 1280),
  "look-wide": () => told("look-wide", "Bread", 1280, 720),
  tall: () => upright("tall", "Thirty Hours, upright", 720, 1280),
  square: () => upright("square", "Thirty Hours, square", 960, 960),
  // The whole film: shown, sent back with two notes, and shown again.
  film: async () => {
    const one = await upright("whole", "Thirty Hours", 1280, 720);
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.clip("film/film.mp4", { ...FILM, w: 1920, h: 1080, light: [8, 0] });
    await one.show("cut", cut());
    await one.note({
      text: "The light comes too hard here.",
      at: { step: "cut" },
      time: 8.1,
      region: { x: 630, y: 150, w: 660, h: 600 },
    });
    await one.decide("cut", { verdict: "changes", note: "Almost. The crust needs more time." });
    one.clip("film/film.mp4", { ...FILM, w: 1920, h: 1080, light: [8, 1.5] });
    await one.show("cut", cut({ say: "The crust takes more time now.", asked: ASKED }));
  },
  // Its third round, which takes the yes.
  "film-last": async () => {
    const asked = [{ time: 8.1, what: "Warmer, less white", done: true }];
    await film("whole").show("cut", cut({ say: "The light is warmer.", asked, credit: CREDIT }));
  },
  // A film on its first round, with one thing he asked for; each `next` is one more round of it.
  "next-first": async () => {
    const one = await upright("next", "Thirty Hours", 1280, 720);
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.clip("film/film.mp4", { ...FILM, w: 1920, h: 1080, light: [8, 0] });
    await one.show("cut", cut());
  },
  "next-note": () =>
    film("next").note({ text: "Softer light here.", at: { step: "cut" }, time: 8.1 }),
  // The looks and the big moment once more, for a round that comes while he looks at the one before.
  "look-next": () =>
    film("look-wide").show("looks", looks("mp4", { say: `Again at ${new Date().toISOString()}.` })),
  "moment-next": () =>
    film("hours").show("moment", moment({ say: `Again at ${new Date().toISOString()}.` })),
  // A film whose ways wait for him.
  ways: async () => {
    const one = film("ways");
    await one.begin();
    await one.invent("intent", { title: "Thirty Hours, its ways" });
    await one.decide("intent", { verdict: "approve", pick: "dough" });
    await one.invent("explore");
  },
  "next-back": () => film("next").decide("cut", { verdict: "changes", note: "Slower, please." }),
  next: () => film("next").show("cut", cut({ say: `Shown again at ${new Date().toISOString()}.` })),
  // A film whose pictures are still being drawn, slowly, by a real page.
  wait: async () => {
    const one = await upright("wait", "Bread", 720, 1280);
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.put(
      "film/index.html",
      '<body style="margin:0;background:#1d1410"><script>window.ready = true; window.draw = (t) => {' +
        " const from = performance.now(); while (performance.now() - from < 120);" +
        " document.body.style.background = 'hsl(' + t * 8 + ' 60% 20%)'; };</script></body>",
    );
    await engine.makeClip({
      ...{ film: one.dir, folder: one.dir, page: "film/index.html", out: "film/film.mp4" },
      ...{ from: 0, to: 42 },
    });
  },
  // An upright film that is finished, and its second version.
  versions: async () => {
    const one = await upright("post", "Bread, the post", 720, 1280);
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.clip("film/film.mp4", { ...FILM, w: 1080, h: 1920, light: [8, 1] });
    await one.show("cut", cut({ credit: CREDIT }));
  },
  "film-square": async () => {
    const one = await upright("square-post", "Bread, square", 960, 960);
    await one.decide("looks", { verdict: "approve", pick: "warm" });
    one.clip("film/film.mp4", { ...FILM, w: 1080, h: 1080, light: [8, 1] });
    await one.show("cut", cut({ credit: CREDIT }));
  },
  // What came of a change to the finished film, and then a second version of it.
  finish: async () => {
    const asked = [{ time: 1, what: "Lighter", done: true }];
    await film("post").show(
      "cut",
      cut({ say: "The first second is lighter now.", asked, credit: CREDIT }),
    );
  },
  // The Director calls a helper back for the change, and his turn is over: nobody listens now.
  "called-back": async () => {
    const { dir } = film("post");
    const main = { session: "walk", who: "main" as const, cwd: dir, reads: true as const };
    const may = (tool: string, input: Record<string, string>, call: string) =>
      engine.host({ ...main, kind: "may", tool, input, call });
    // A drawing job names the skills it needs, or the engine refuses it.
    const words = "Video: post\nOpen: nothing new\nMake it lighter.";
    await may("Bash", { command: "framevise next" }, "t0");
    await engine.host({ ...main, kind: "opened", skill: "fv-film" });
    await may(
      "Agent",
      { subagent_type: "fv-animator", description: "The film", prompt: words },
      "t1",
    );
    await engine.host({ ...main, kind: "called", call: "t1", started: "h1", ended: false });
    await engine.host({ ...main, kind: "ended", who: "helper", helper: "h1" });
    await may("SendMessage", { to: "h1", summary: "Lighter, and quieter", message: words }, "t2");
    const running = [{ id: "h1", agent: "fv-animator" }];
    await engine.host({ ...main, kind: "rested", text: "It gets lighter.", running });
  },
  "helper-stops": async () => {
    const main = { session: "walk", who: "main" as const, cwd: film("post").dir };
    await engine.host({ ...main, kind: "ended", who: "helper", helper: "h1" });
  },
  // What the user is told of outside the window: rounds, and a question among what is only said.
  "turn-first": async () => {
    await film("turn").begin();
    await film("turn").invent("intent");
  },
  "turn-same": () => film("turn").invent("intent"),
  "turn-second": () => film("turn").invent("intent", { say: "The same, with fewer words." }),
  "turn-says": () => engine.stepAnswer({ film: film("turn").dir, words: "I look for its song." }),
  "turn-asks": () => engine.stepAnswer({ film: film("turn").dir, words: "Who will see it?" }),
  "turn-other": async () => {
    await film("other").begin();
    await film("other").invent("intent", { title: "The other one" });
  },
  "second-version": () => film("post-2").begin("post"),
};
await make[what]?.();
