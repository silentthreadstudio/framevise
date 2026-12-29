import { describe, expect, test } from "bun:test";
import type { Decision, RoomFilmResponse, RoomGate, Sheet, StepId } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { FilmList } from "../../../src/renderer/features/films/index.ts";
import { StepView, stepOf } from "../../../src/renderer/features/steps/index.ts";
import {
  answered,
  backTo,
  lacksPick,
  numbersOf,
  onYes,
  pickOf,
  placeOf,
  sendWords,
  sourceOf,
  spotOf,
  standing,
  struck,
  wider,
  yesWords,
} from "../../../src/renderer/features/steps/model.ts";
import { nameWidth } from "../../../src/renderer/features/steps/Rows.tsx";
import { createRoomClient, type RoomClient } from "../../../src/renderer/shared/engine/index.ts";
import {
  addNote,
  begin,
  bringBack,
  type Draft,
  type Mark,
  moveAside,
  settle,
  stampOf,
  writeMark,
} from "../../../src/renderer/shared/review/draft.ts";
import { firstTable } from "../../../src/renderer/shared/review/Markdown.tsx";
import { send } from "../../../src/renderer/shared/review/send.ts";
import { films } from "./app/film.ts";

const all = films();
const detailOf = (slug: string): RoomFilmResponse => {
  const film = all.find((one) => one.slug === slug);
  if (!film) throw new Error(`no film ${slug}`);
  return film.answer;
};
const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" });
const draft = (more: Partial<Draft> = {}): Draft => ({
  on: "",
  note: "",
  notes: [],
  earlier: [],
  ...more,
});

function page(gateId: string, detail = detailOf(gateId.split(".")[0] ?? "")): string {
  const step = stepOf(gateId);
  if (!step) throw new Error(`no step in ${gateId}`);
  return renderToStaticMarkup(
    <StepView
      gateId={gateId}
      step={step}
      title="Thirty Hours"
      detail={detail}
      client={client}
      online
      version="1"
      onOpen={() => {}}
    />,
  );
}
/** What is read, without the markup. */
const read = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("which screen", () => {
  test("a step of a new film has its own; the older gates keep theirs", () => {
    expect(stepOf("lio.intent")).toBe("intent");
    expect(stepOf("lio.plan")).toBe("plan");
    const old = ["research", "concept", "script", "look", "styleframes", "beat", "film", "voice"];
    expect(old.map((gate) => stepOf(`lio.${gate}`))).toEqual(old.map(() => undefined));
  });

  test("a new film is listed by its name and its step", () => {
    const { answer, slug, title } = all[0] as (typeof all)[number];
    const summary = {
      film: slug,
      title,
      mode: "film" as const,
      stage: answer.stage,
      gate: answer.gates[0]?.gate ?? null,
      job: null,
      approvals: { done: 0, of: 6, now: "intent", steps: [] },
      steps: true as const,
    };
    const html = read(
      renderToStaticMarkup(
        <FilmList films={[summary, { ...summary, film: "b", gate: null }]} onOpen={() => {}} />,
      ),
    );
    expect(html).toContain("Thirty Hours Intent Go to Intent");
    // With nothing waiting it still opens, to look back.
    expect(html).toContain("Thirty Hours Intent Open");
  });

  test("a later version stands right after the first, and says which one it is", () => {
    const { answer } = all[0] as (typeof all)[number];
    const one = (film: string, more: object = {}) => ({
      ...{ film, title: film, mode: "film" as const, stage: "intent", job: null },
      gate: null,
      approvals: { done: 0, of: 6, now: "intent", steps: [] },
      steps: true as const,
      ...more,
    });
    const list = [
      one("bread-3", { after: "bread-2", title: "Bread, but loud" }),
      one("apple"),
      one("bread-2", { after: "bread", gate: answer.gates[0]?.gate ?? null }),
      one("bread", { title: "Bread", stage: null }),
      // Its first version is no longer here, and two that name each other are no order.
      one("lost-2", { after: "lost" }),
      one("x", { after: "y" }),
      one("y", { after: "x" }),
    ];
    const html = renderToStaticMarkup(<FilmList films={list} onOpen={() => {}} />);
    const rows = html.split("<li").slice(1).map(read);
    const starts = ["Bread Finished", "Version 2 of Bread Intent", "Bread, but loud Version 3 of"];
    for (const [i, start] of starts.entries()) expect(rows[i]?.split("> ")[1]).toStartWith(start);
    expect(rows.slice(3).map((row) => row.split("> ")[1]?.split(" ")[0])).toEqual([
      "apple",
      "lost-2",
      "x",
      "y",
    ]);
  });
});

describe("a step on screen", () => {
  test("asks its question over the answers, and takes no yes before a pick", () => {
    const html = page("three.intent");
    expect(html).toContain("Which video is it?</h1>");
    for (const title of ["The baker", "The dough", "The street"]) expect(html).toContain(title);
    expect(html).toMatch(/<button[^>]*class="primary bar-yes"[^>]*disabled=""/);
    expect(read(html)).toContain("Write a note Pick one first");
  });

  test("Intent shows the film, what can be changed, and the answer it would take", () => {
    const html = page("clear.intent");
    expect(html).toContain("The loaf that takes thirty hours</h1>");
    expect(html).toContain('aria-label="Change Length, 60 seconds"');
    expect(html).toContain('aria-label="Play Voice: Calm"');
    expect(html).toMatch(/id="pick-crumbs"[^>]*aria-pressed="true"/);
    expect(read(html)).toContain("Only crumbs are left Suggested");
    expect(read(html)).toContain("Yes, go on");
    // The one place to write is the bar.
    expect(html).not.toMatch(/<textarea|<input/);
  });

  test("what is not made yet has its place, and no key to play it", () => {
    const html = page("clear-gaps.intent");
    expect(read(html)).toContain("The sketch comes here");
    expect(html).not.toContain("Play Voice");
    expect(html).toContain("Play Sound: Quiet");
    expect(html).not.toContain("late.svg");
  });

  test("a new round says what he wrote and what is no longer as it was", () => {
    const html = read(page("clear-again.intent"));
    expect(html).toContain("Your note Make it tall, for phones. 30 seconds is enough.");
    expect(html).toContain("Length not 60 30 seconds Change");
    expect(html).toContain("Shape not Wide Tall Change");
    expect(html).toContain("Voice Calm Change");
  });

  test("before there is anything to judge he sees his idea, and each sketch in its place", () => {
    const wait = page("begun.intent");
    expect(wait).toContain("A video about why good bread takes thirty hours.</h1>");
    expect(read(wait)).toContain("The Director is reading it. One to three minutes.");
    expect(read(wait)).toContain("Add something");
    const drawn = page("begun-drawn.intent");
    expect(drawn.match(/aria-current|media\/begun-drawn\/tried/g)?.length).toBeGreaterThan(2);
    // The one that came first stays first.
    expect(read(drawn)).toMatch(/Beginning\s+Middle/);
  });

  test("with words alone it is a sheet to say yes to", () => {
    const html = page("words.intent");
    expect(html).toContain('class="paper"');
    expect(read(html)).toContain("Tall 9:16");
    expect(html).not.toMatch(/<button[^>]*bar-yes[^>]*disabled=""/);
    expect(html).toContain('title="Yes goes on to Explore."');
  });

  test("what was sent stays, with where it was said and who understood what", () => {
    // A step the film has left is looked back at: what he chose, his words, and the way on.
    const back = read(page("plan.intent"));
    expect(back).toContain("You look back at Intent");
    expect(back).toContain("You chose The dough Your pick");
    expect(back).toContain("You wrote “The dough. But let the baker have the last word.”");
    expect(back).toContain("Nothing changes here Back to Film Plan");
    expect(page("plan.intent")).not.toContain("bar-write");
    const chat = read(page("plan.explore"));
    expect(chat).toContain("You chose The clock with no hands Your pick");
    expect(chat).toContain("yeah the clock one, that&#x27;s it");
    expect(read(page("again.intent"))).toContain("You brought it");
    const asked = read(page("asked.plan"));
    expect(asked).toContain("You asked for a change in the app");
    // The page of the plan, which names its rows, comes a moment later.
    expect(asked).toContain("Row 7: Too long. I am asleep before the dough is.");
  });

  test("shown again, it says what was asked and what came of it", () => {
    const html = read(page("again.plan"));
    expect(html).toContain("Round 2");
    expect(html).toContain("You asked: The middle is slow. Get the child in earlier.");
    expect(html).toContain("The Director: Four seconds now, it was six.");
  });

  test("a step that is not there says so", () => {
    const html = read(page("ways.plan"));
    expect(html).toContain("Film Plan is not here yet");
    // Another step waits, so the bar leads there and takes no yes here.
    expect(html).toContain("Explore is ready Go there Write a note");
  });

  test("no word of the trade is on any of them", () => {
    const gates = all.flatMap(({ answer }) => answer.gates.map(({ gate }) => gate.gate_id));
    for (const gate of gates) {
      expect(read(page(gate))).not.toMatch(/\b(beat|gate|animatic|stage|submission|submitted)\b/i);
    }
  });
});

describe("the rules", () => {
  const whole = (text: string): Mark => ({ key: text, at: { step: "intent" }, text });
  const three: Sheet = {
    say: "x",
    answers: ["a", "b", "c"].map((id) => ({ id, title: `Way ${id}`, line: "x" })),
  };

  test("a look or a clip is picked by its picture: words alone leave open which one", () => {
    const said = draft({ marks: [whole("Nice.")] });
    expect(lacksPick("looks", three, said)).toBe("Pick one first");
    expect(lacksPick("moment", three, draft({ pick: "a" }))).toBeUndefined();
    expect(lacksPick("intent", three, said)).toBeUndefined();
    expect(lacksPick("intent", three, draft({ writing: whole("The first.") }))).toBeUndefined();
    expect(lacksPick("intent", three, draft({ writing: whole(" ") }))).toBeDefined();
    expect(lacksPick("intent", three, draft({ marks: [mark({})] }))).toBeDefined();
  });

  test("the yes says which one, and what goes with it", () => {
    const yes = (more: Partial<Draft>, step: StepId = "intent") =>
      yesWords(step, three, draft(more));
    const marks = [whole("One."), whole("Two.")];
    // On Intent the picture says which one, and a question is not what the yes is about.
    expect(yes({ pick: "b" })).toBe("Yes, go on");
    expect(yes({})).toBe("Yes, go on");
    const ways = { ...three, answers: three.answers?.map((one) => ({ ...one, file: "a.svg" })) };
    expect(yesWords("intent", ways, draft({ pick: "b" }))).toBe("Yes, this one");
    // The film ends with a yes: with notes there is none, and words from before are not lost.
    expect(yesWords("cut", { say: "", file: "film.mp4" }, draft())).toBe("Yes, it is done");
    expect(
      lacksPick("cut", { say: "" }, draft({ earlier: [{ key: "e", text: "Lower." }] })),
    ).toBeDefined();
    expect(yesWords("looks", ways, draft({ pick: "b" }))).toBe("Yes, this one");
    const changed = { ...whole("Tall"), was: "Wide" };
    expect(yes({ marks: [changed] })).toBe("Yes, with 1 change");
    // With words of his the notes are sent first, and the yes stands beside.
    expect(yes({ marks: [changed, ...marks] })).toBe("Yes, with my notes");
    expect(yes({}, "explore")).toBe("Yes, plan the film");
    expect(yes({ marks })).toBe("Yes, with my notes");
    expect(yes({ writing: whole("Only this.") })).toBe("Yes, with my notes");
  });

  test("one button sends all that waits, and says how much it is", () => {
    const marks = [whole("One."), whole("Two.")];
    const changed = { ...whole("Tall"), was: "Wide" };
    expect(sendWords(draft({ marks }))).toBe("Send 2 notes");
    expect(sendWords(draft({ marks, writing: whole("Three.") }))).toBe("Send 3 notes");
    expect(sendWords(draft({ marks, writing: { ...whole("Two again."), key: "Two." } }))).toBe(
      "Send 2 notes",
    );
    expect(sendWords(draft({ marks: [changed, ...marks] }))).toBe("Send 2 notes and 1 change");
    expect(sendWords(draft({ writing: whole("Only this.") }))).toBe("Send 1 note");
  });

  test("notes are numbered by their second, those on all of it last", () => {
    const at = (key: string, time?: number): Mark => ({
      ...{ key, at: { step: "cut" }, text: key },
      ...(time === undefined ? {} : { time }),
    });
    const numbers = numbersOf(
      draft({ marks: [at("all"), at("late", 11), at("early", 5)], writing: at("new", 7) }),
    );
    expect([...numbers]).toEqual([
      ["early", 1],
      ["late", 2],
      ["all", 3],
      ["new", 4],
    ]);
  });

  test("a step the film has left behind leads back to where the film is", () => {
    const row = (stage: string, status: string) => ({ gate: { stage, status } });
    const film = {
      stage: "moment",
      gates: [row("explore", "decided"), row("moment", "pending")],
    } as unknown as RoomFilmResponse;
    expect(backTo(film, "explore")).toBe("moment");
    expect(backTo(film, "moment")).toBeUndefined();
    expect(backTo(film, "cut")).toBeUndefined();
    expect(backTo({ ...film, stage: null }, "explore")).toBe("cut");
  });

  test("the suggested answer goes with a yes, until he takes another or writes his own", () => {
    const sheet: Sheet = {
      say: "x",
      ask: "How should it end?",
      answers: [
        { id: "a", title: "A", suggested: true },
        { id: "b", title: "B" },
      ],
    };
    const own = { ...whole("It never ends."), at: { step: "intent", ask: true } } as Mark;
    expect(pickOf("intent", sheet, draft())).toBe("a");
    expect(pickOf("intent", sheet, draft({ pick: "b" }))).toBe("b");
    expect(pickOf("intent", sheet, draft({ writing: own }))).toBeUndefined();
    const drawn = { ...sheet, answers: sheet.answers?.map((one) => ({ ...one, file: "a.svg" })) };
    expect(pickOf("intent", drawn, draft())).toBeUndefined();
    // Which film it is, he says himself.
    expect(pickOf("explore", sheet, draft())).toBeUndefined();
    // Of one clip there is nothing to pick.
    const clips = (sheet.answers ?? []).map((one) => ({ ...one, file: "a.mp4" }));
    expect(pickOf("moment", { ...sheet, answers: clips }, draft())).toBeUndefined();
    expect(pickOf("moment", { ...sheet, answers: clips.slice(0, 1) }, draft())).toBe("a");
    expect(lacksPick("intent", sheet, draft({ marks: [own] }))).toBeUndefined();
  });

  test("a changed value strikes only what is no longer so", () => {
    expect(struck("60 seconds", "30 seconds")).toBe("60");
    expect(struck("Wide", "Tall")).toBe("Wide");
    expect(struck("A calm voice", "A dry voice")).toBe("A calm");
  });

  test("a picture that comes later takes nothing from him; another round moves his words", () => {
    const detail = detailOf("clear-gaps");
    const [row] = detail.gates;
    const shown = row?.submission?.shown;
    if (!row?.submission || !shown) throw new Error("nothing shown");
    const media = [...shown.media, { path: "shown/intent/1/late.svg", w: 1, h: 1 }];
    const now = (more: object): RoomFilmResponse => ({
      ...detail,
      gates: [
        { ...row, submission: { ...row.submission, files: [], shown: { ...shown, ...more } } },
      ] as RoomGate[],
    });
    const stamp = stampOf(detail, "clear-gaps.intent");
    expect(stampOf(now({ media }), "clear-gaps.intent")).toBe(stamp);
    expect(stampOf(now({ round: 2 }), "clear-gaps.intent")).not.toBe(stamp);
  });

  test("whose move it is: his here, his on another step, the team's, or a change at the end", () => {
    const turn = (gateId: string, detail = detailOf(gateId.split(".")[0] ?? "")) =>
      standing(detail, gateId);
    expect(turn("plan.plan")).toMatchObject({ turn: "answer", gateId: "plan.plan" });
    expect(turn("plan.intent")).toMatchObject({ turn: "elsewhere", gateId: "plan.plan" });
    expect(turn("making.intent")).toMatchObject({ turn: "team", gateId: "making.plan" });
    expect(turn("asked.plan")).toMatchObject({ turn: "team", gateId: "asked.plan" });
    const over = { ...detailOf("plan"), stage: null };
    expect(turn("plan.cut", over)?.turn).toBe("change");
    expect(turn("plan.intent", over)).toBeUndefined();
  });

  test("what a note is on grows by a press: its second, its clip, all of it", () => {
    const at = { step: "moment", answer: "a" } as const;
    const clip = wider({ at, time: 2, on: "Way a, 0:02" }, three);
    expect(clip).toEqual({ at, on: "Way a" });
    expect(wider(clip, three)).toEqual({ at: { step: "moment" } });
  });

  test("a look that settles the big moment too says so, and goes on to the film", () => {
    expect(onYes("looks", { say: "x", alsoMoment: true })).toBe(
      "Yes settles the look and the big moment. The film comes next.",
    );
  });

  test("a long name of a row has two lines, and its words stay whole", () => {
    expect(nameWidth(["Length", "Voice"])).toBe(6);
    expect(nameWidth(["Length", "Words on screen"])).toBe(8);
    expect(nameWidth(["Everything that is heard while nobody speaks"])).toBe(14);
  });

  test("a source opens only an address of the web, by its site's name", () => {
    expect(sourceOf("https://www.example.org/a")).toEqual({
      href: "https://www.example.org/a",
      site: "example.org",
    });
    expect(sourceOf("https://user:word@example.org/")).toBeUndefined();
    expect(sourceOf("file:///etc/hosts")).toBeUndefined();
  });

  test("an answer from before the app said where it came from claims nothing", () => {
    const old: Decision = { verdict: "approve", at: "2026-01-01T00:00:00.000Z" };
    expect(answered(old)).toBe("You said yes");
  });

  test("rows count from 1 without the table's head, and a cell keeps a written bar", () => {
    const table = firstTable(
      "# Plan\n\n| S | M |\n|--|:-:|\n| 0-3 | One \\| two |\n| 3-6 | Three |\n\nEnd",
    );
    expect(table?.rows).toEqual([
      ["0-3", "One | two"],
      ["3-6", "Three"],
    ]);
    expect([table?.before.trim(), table?.after.trim()]).toEqual(["# Plan", "End"]);
    expect(placeOf({ step: "plan", row: 2 }, { say: "x" }, table?.rows ?? [])).toBe("3-6, Three");
    expect(firstTable("| no | table |")).toBeUndefined();
  });
});

const mark = (more: Partial<Mark>): Mark => ({
  ...{ key: "m1", at: { step: "moment", answer: "slow" }, text: "Lower." },
  ...more,
});

describe("notes at a second and on a place", () => {
  test("a note is there from its first letter to its last", () => {
    const once = writeMark(draft(), mark({ text: "L" }));
    const twice = writeMark(writeMark(once, mark({})), mark({ key: "m2" }));
    expect(twice.marks?.map(({ key, text }) => [key, text])).toEqual([
      ["m1", "Lower."],
      ["m2", "Lower."],
    ]);
    expect(writeMark(twice, mark({ text: "" })).marks?.map(({ key }) => key)).toEqual(["m2"]);
  });

  test("another round keeps the words and the second, and not a place in a picture that is gone", () => {
    const region = { x: 1, y: 2, w: 3, h: 4 };
    const { earlier } = moveAside(draft({ marks: [mark({ time: 2.1, region })] }), "two");
    expect(earlier).toEqual([
      { key: "m1", at: { step: "moment", answer: "slow" }, text: "Lower.", time: 2.1 },
    ]);
    const sheet: Sheet = {
      say: "x",
      answers: [{ id: "slow", title: "Like a sunrise", line: "Slow." }],
    };
    expect(spotOf(earlier[0] ?? {}, sheet, [])).toBe("Like a sunrise, 0:02.10");
  });

  test("they are sent with the round he saw, before the answer with the same round", async () => {
    const detail = detailOf("three");
    const sent: unknown[] = [];
    const room = {
      film: async () => detail,
      note: async (note: unknown) => sent.push(note),
      decide: async (_: string, decision: unknown) => sent.push(decision),
    } as unknown as RoomClient;
    const region = { x: 420, y: 100, w: 440, h: 400 };
    await send({
      client: room,
      film: "three",
      gateId: "three.intent",
      verdict: "changes",
      round: 2,
      draft: {
        ...draft(),
        marks: [
          mark({ key: "m0", at: { step: "moment", answer: "cut" }, text: "All of it." }),
          mark({ time: 2.1, region, on: "Like a sunrise, 0:02" }),
          mark({ key: "m2", text: " " }),
        ],
        on: stampOf(detail, "three.intent"),
      },
      sent: () => {},
    });
    expect(sent).toEqual([
      { film: "three", text: "All of it.", at: { step: "moment", answer: "cut", round: 2 } },
      {
        ...{ film: "three", text: "Lower.", time: 2.1, region },
        at: { step: "moment", answer: "slow", round: 2 },
      },
      { verdict: "changes", round: 2 },
    ]);
  });
});

/** `plan` with one more step waiting, shown twice when `earlier` is there. */
function watched(step: StepId, sheet: Sheet, earlier = false): RoomFilmResponse {
  const detail = structuredClone(detailOf("plan"));
  const media = ["a.mp4", "b.mp4", "film.mp4"].map((path) => ({
    ...{ path, w: 1280, h: 720, seconds: 3 },
    sound: path !== "b.mp4",
  }));
  const submission = (round: number) => ({
    files: media.map(({ path }) => ({ path, kind: "video" as const, bytes: 9 })),
    truncated: false,
    shown: { round, sheet, media },
  });
  detail.stage = step;
  detail.gates.push({
    gate: { gate_id: `plan.${step}`, stage: step, status: "pending" },
    submission: submission(earlier ? 2 : 1),
    ...(earlier ? { earlier: [submission(1)] } : {}),
  } satisfies RoomGate);
  return detail;
}

describe("what is watched", () => {
  const answers = [
    { id: "a", title: "At once", line: "Dark, and then light.", file: "a.mp4" },
    { id: "b", title: "Like a sunrise", line: "We see it coming.", file: "b.mp4" },
  ];
  const trade =
    /\b(scenes?|takes?|sketch(es)?|animatic|styleframes?|beat|gate|stage|submission)\b/i;

  test("looks play together, and their parts are not mixed until he asks", () => {
    const told = answers.map((one, i) =>
      i === 0
        ? { ...one, colours: ["#1f35f2", "#fbf0dc"], letters: "a.png", suggested: true as const }
        : one,
    );
    const html = page("plan.looks", watched("looks", { say: "Two.", answers: told }));
    expect(read(html)).toContain("How should it look?");
    expect(read(html)).toContain("Dark, and then light. Suggested");
    expect(read(html)).toContain("Pick one first");
    expect(html).toContain('aria-label="Play both videos"');
    expect(read(html)).toContain("Mix them");
    expect(html).not.toContain("mix-colours");
    expect(read(html)).not.toMatch(trade);
    const plain = page("plan.looks", watched("looks", { say: "Two.", answers, alsoMoment: true }));
    expect(read(plain)).toContain("Your pick settles two things: the look, and the big moment.");
    expect(read(plain)).not.toContain("Suggested");
  });

  test("what the Director doubts stands under each look, and not over all of them", () => {
    const doubts = ["It may look cheap.", "The end blurs."];
    const doubted = answers.map((one, i) => ({ ...one, weak: doubts[i] }));
    const html = read(page("plan.looks", watched("looks", { say: "Two.", answers: doubted })));
    expect(html).toContain("Dark, and then light. Not sure: It may look cheap.");
    expect(html).toContain("We see it coming. Not sure: The end blurs.");
    expect(html).not.toContain("The Director is not sure");
  });

  test("before there is a look he sees the big moment of his plan", () => {
    const wait = (step: StepId, more: object = {}, moments = true) => {
      const detail = watched(step, { say: "" });
      detail.gates.pop();
      const plan = detail.gates.find(({ gate }) => gate.stage === "plan");
      if (!plan?.submission?.shown) throw new Error("no plan");
      plan.gate = {
        ...{ gate_id: "plan.plan", stage: "plan", status: "decided" },
        decision: { verdict: "approve", at: "2026-12-20T19:42:10.000Z", options: [] },
      };
      const one = { seconds: 3, see: "It lands.", file: "shown/plan/1/p.svg" };
      plan.submission.shown.media = [{ path: one.file, w: 160, h: 90 }];
      plan.submission.files = [{ path: one.file, kind: "image", bytes: 9 }];
      plan.submission.shown.sheet = moments
        ? {
            say: "x",
            moments: [
              { ...one, title: "Rain" },
              { ...one, title: "Dry", big: true },
            ],
          }
        : { say: "x" };
      detail.work = { director: "working", files: [], helpers: [], ...more };
      return page(`plan.${step}`, detail);
    };
    const since = "2026-12-20T19:42:10.000Z";
    const maker = { agent: "fv-animator", task: "Look one: cut paper", since, state: "working" };
    const html = wait("looks", { helpers: [maker, { ...maker, task: "Old", state: "back" }] });
    // What he chose stays; who makes the next thing is said at the top.
    expect(read(html)).toContain("Your plan stays. Now it gets its look.");
    expect(read(html)).toContain("The big moment of your plan");
    expect(html).toContain("p.svg");
    expect(read(html)).not.toContain("Old");
    expect(read(html)).not.toMatch(/\b(beat|gate|stage|submission)\b/i);
    expect(read(wait("moment"))).toContain("Now it gets its big moment.");
    // A plan he brought has no sketch: nothing is made up for it.
    const bare = wait("looks", { director: "away", away: true }, false);
    expect(read(bare)).toContain("Nobody is listening now. Write “go on” in the chat");
    expect(bare).not.toContain("<img");
  });

  test("the film offers the round before, and no word of how it is made", () => {
    const sheet = { say: "The whole film.", file: "film.mp4" };
    const asked = [
      { time: 1, what: "Less to read", done: true },
      { time: 2, what: "Lighter honey", done: false, why: "Lighter looked like plastic." },
    ];
    const html = read(page("plan.cut", watched("cut", { ...sheet, asked }, true)));
    expect(html).toContain("Round 1 Round 2 Both");
    expect(html).toContain("You asked for 0:01 Less to read Done");
    expect(html).toContain("0:02 Lighter honey Not done Lighter looked like plastic.");
    expect(html).toContain("Yes, it is done");
    expect(html).not.toMatch(trade);
    expect(read(page("plan.cut", watched("cut", sheet)))).not.toContain("Round 1");
  });

  test("while the film is made he reads its seconds, and the time only when it is known", () => {
    const making = (more: object, html = read) => {
      const detail = watched("cut", { say: "", file: "film.mp4" });
      detail.gates.pop();
      detail.work = { director: "working", helpers: [], files: [], ...more };
      return html(page("plan.cut", detail));
    };
    const html = making({ making: { seconds: 26, of: 42 } });
    expect(html).toContain("Your film is being made 26 of 42 seconds ready Go to another film");
    expect(making({}, String)).toContain('placeholder="Write to the team about it"');
    expect(making({ making: { seconds: 26, of: 42, left: 890 } })).toContain(
      "ready About 15 minutes left",
    );
    expect(making({})).not.toContain("ready");
    expect(making({})).not.toMatch(trade);
    // Whoever was called back is named, though the Director's turn is over and he hears nothing.
    const since = "2026-12-20T19:42:10.000Z";
    const helper = { agent: "fv-animator", task: "Second 7 again", since, state: "working" };
    const again = making({ director: "away", helpers: [helper] });
    expect(again).toContain("Your film is being made");
    const nobody = making({ director: "resting", away: true });
    expect(nobody).toContain("Nobody works on your film now Go on in the chat.");
  });

  test("after the last yes it takes notes and a change, and no second yes", () => {
    const detail = watched("cut", { say: "The whole film.", file: "film.mp4" });
    const at = detail.gates.length - 1;
    const row = detail.gates[at] as RoomGate;
    const { gate_id, stage } = row.gate;
    const decision: Decision = { verdict: "approve", at: "2026-12-20T19:42:10.000Z", from: "app" };
    detail.gates[at] = { ...row, gate: { gate_id, stage, status: "decided", decision } };
    detail.stage = null;
    detail.finished = {
      folder: "~/Movies/bread/finished",
      film: { path: "finished/Bread.mp4", bytes: 90e6, seconds: 42 },
      phone: { path: "finished/Bread, small.mp4", bytes: 8.2e6 },
    };
    const html = page("plan.cut", detail);
    expect(read(html)).toContain("Your film is done You can still ask for one more change.");
    expect(read(html)).toContain("Bread.mp4 42 seconds, in the folder of the film Show in Finder");
    expect(html).toContain('title="~/Movies/bread/finished/Bread.mp4"');
    expect(read(html)).toContain("Small copy for the phone 8 MB, easy to send Show in Finder");
    expect(read(html)).toContain("You said yes in the app");
    expect(html).toContain('placeholder="Ask for one more change"');
    expect(html).not.toContain("bar-yes");
  });
});

describe("the note he writes", () => {
  const seven = { at: { step: "plan", row: 7 }, on: "24-28, The child" } as const;
  const all = { at: { step: "plan" } } as const;
  const typed = (d: Draft, text: string): Draft =>
    d.writing ? { ...d, writing: { ...d.writing, text } } : d;

  test("words on nothing yet go to the thing he points at; those on another wait", () => {
    const loose = typed(begin(draft(), all, true), "Shorter.");
    const placed = begin(loose, seven, true);
    expect(placed.writing).toMatchObject({ ...seven, text: "Shorter." });
    const next = begin(placed, { at: { step: "plan", row: 2 } }, true);
    expect(next.marks).toMatchObject([{ ...seven, text: "Shorter." }]);
    expect(next.writing?.text).toBe("");
    // To the team nothing waits: the words come along.
    expect(begin(placed, all, false).writing?.text).toBe("Shorter.");
    expect(begin(placed, all, false).marks).toBeUndefined();
  });

  test("a note that is changed keeps its place, and without words it is gone", () => {
    const one = addNote(typed(begin(draft(), seven, true), " Shorter. "));
    const [mark] = one.marks as [Mark];
    expect(mark.text).toBe("Shorter.");
    expect(addNote({ ...one, writing: { ...mark, text: "Longer." } }).marks).toEqual([
      { ...mark, text: "Longer." },
    ]);
    expect(addNote({ ...one, writing: { ...mark, text: " " } }).marks).toEqual([]);
  });

  test("another round keeps the open words open, and the others apart until he uses them", () => {
    const one = addNote(typed(begin(draft({ on: "one" }), seven, true), "Shorter."));
    const both = typed(begin(one, seven, true), "And lou");
    const moved = moveAside(both, "two");
    expect(moved.marks).toBeUndefined();
    expect(moved.writing).toMatchObject({ ...all, text: "24-28, The child: And lou" });
    expect(moved.writing?.on).toBeUndefined();
    expect(moved.earlier).toMatchObject([{ ...seven, text: "Shorter." }]);
    const again = bringBack(moved, moved.earlier[0]?.key ?? "");
    expect(again.marks).toMatchObject([{ ...all, text: "24-28, The child: Shorter." }]);
    expect(again.earlier).toEqual([]);
    expect(settle(both, "one").writing).toEqual(both.writing as Mark);
  });

  test("the round is part of what was on screen", () => {
    const detail = detailOf("plan");
    const next = structuredClone(detail);
    const shown = next.gates.find(({ gate }) => gate.stage === "plan")?.submission?.shown;
    if (shown) shown.round = 2;
    expect(stampOf(next, "plan.plan")).not.toBe(stampOf(detail, "plan.plan"));
  });

  test("they are sent first, once each, then the answer with the pick", async () => {
    const detail = detailOf("three");
    const sent: unknown[] = [];
    const room = {
      film: async () => detail,
      note: async (note: unknown) => sent.push(note),
      decide: async (gate: string, decision: unknown) => sent.push([gate, decision]),
    } as unknown as RoomClient;
    const at = { step: "intent", answer: "street" } as const;
    const done: string[] = [];
    await send({
      client: room,
      film: "three",
      gateId: "three.intent",
      verdict: "approve",
      draft: {
        ...draft({ pick: "dough" }),
        marks: [
          { key: "w1", at: { step: "intent" }, text: "Yes." },
          { key: "s", at, text: "Keep the window." },
          { key: "w2", at: { step: "intent" }, text: "And louder." },
        ],
        on: stampOf(detail, "three.intent"),
      },
      sent: (key) => done.push(key),
    });
    expect(sent).toEqual([
      { film: "three", text: "Keep the window.", at },
      ["three.intent", { verdict: "approve", note: "Yes.\nAnd louder.", pick: "dough" }],
    ]);
    expect(done).toEqual(["s"]);
  });
});
