import { describe, expect, test } from "bun:test";
import type { Decision, RoomFilmResponse, RoomGate, Sheet, StepId } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import {
  cameLine,
  firstChange,
  onFinds,
  threadOf,
} from "../../../src/renderer/features/steps/comments.ts";
import { StepView, stepOf } from "../../../src/renderer/features/steps/index.ts";
import {
  answered,
  askedBy,
  backTo,
  goesOn,
  lacksPick,
  onYes,
  pickOf,
  placeOf,
  question,
  sourceOf,
  spotOf,
  standing,
  struck,
  wider,
  yesWords,
} from "../../../src/renderer/features/steps/model.ts";
import { Box } from "../../../src/renderer/features/steps/parts/Box.tsx";
import { Keys } from "../../../src/renderer/features/steps/parts/Keys.tsx";
import { sendWords } from "../../../src/renderer/features/steps/parts/StepBar.tsx";
import { timeWords } from "../../../src/renderer/features/steps/team/time.ts";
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
});

describe("the question of a step", () => {
  test("is asked at the yes, but where the page asks it over its answers", () => {
    const answers = [{ id: "a", title: "Yes" }];
    expect(askedBy("explore", { say: "", ask: "Which way?", answers })).toBe("Which way?");
    expect(askedBy("plan", { say: "", ask: "Is it?" })).toBe("Is it?");
    expect(askedBy("plan", { say: "", ask: "Is it?", answers })).toBeUndefined();
    expect(askedBy("cut", { say: "" })).toBeUndefined();
  });

  test("offers no choice where one clip tries several moments", () => {
    const scene = { title: "The dot", from: 0, to: 2 };
    const tries: Sheet = { say: "", scenes: [{ ...scene, moment: 3 }] };
    expect(question("moment", { say: "", scenes: [scene] })).toBe("Which one is the big moment?");
    expect(question("moment", tries)).toBe("Do these moments work?");
    expect(question("moment", { ...tries, ask: "Do they carry it?" })).toBe("Do they carry it?");
  });
});

describe("a step on screen", () => {
  test("asks its question over the answers, and takes no yes before a pick", () => {
    const html = page("three.intent");
    expect(html).toContain("Which video is it?</h1>");
    for (const title of ["The baker", "The dough", "The street"]) expect(html).toContain(title);
    expect(html).toMatch(/<button[^>]*class="bare key key-yes"[^>]*disabled=""/);
    expect(read(html)).toContain("Pick one first");
  });

  test("Intent shows the film, what can be changed, and the answer it would take", () => {
    const html = page("clear.intent");
    expect(html).toContain("The loaf that takes thirty hours</h1>");
    // Each setting is a row that opens, and what can be heard of it plays without a choice.
    expect(html).toContain("Press one to change it");
    expect(html).toContain('aria-label="Length: 60 seconds. Change it"');
    expect(html).toMatch(/id="pick-crumbs"[^>]*aria-pressed="true"/);
    expect(read(html)).toContain("Only crumbs are left Suggested");
    expect(read(html)).toContain("Yes, go on");
    // Closed, the box has no field: one press opens the panel with it.
    expect(read(html)).toContain("Ask, or comment");
    expect(html.match(/<textarea|<input/g)).toBeNull();
  });

  test("what is not made yet has its place, and no key to play it", () => {
    const html = page("clear-gaps.intent");
    expect(html).toContain("No sketch yet");
    expect(html).not.toContain("late.svg");
  });

  test("with no sketch yet there are no empty frames, and who draws one is seen", () => {
    const clear = detailOf("clear");
    const at = "2026-01-01T10:00:00.000Z";
    const none: RoomFilmResponse = {
      ...structuredClone(clear),
      who: { state: "yours", since: at },
      work: { ...clear.work, helpers: [] } as RoomFilmResponse["work"],
    };
    const sheet = none.gates[0]?.submission?.shown?.sheet;
    delete sheet?.pictures;
    const helper = { id: "a", agent: "fv-animator", task: "Draws the end", since: at };
    const drawn: RoomFilmResponse = {
      ...none,
      work: {
        ...clear.work,
        helpers: [{ ...helper, state: "working" }],
      } as RoomFilmResponse["work"],
    };
    const [still, busy] = [none, drawn].map((one) => page("clear.intent", one));
    expect(still).not.toContain("strip-blank");
    expect(read(still ?? "")).toContain("No sketch yet");
    expect(read(busy ?? "")).toContain("The Animator works on your idea");
  });

  test("a new round says what he wrote and what is no longer as it was", () => {
    const html = read(page("clear-again.intent"));
    // His words of the round before are kept, under their round.
    const [first] = threadOf({ detail: detailOf("clear-again"), step: "intent" });
    expect(first?.round).toBe(1);
    expect(first?.comments.map(({ text, went }) => [text, went])).toEqual([
      ["Make it tall, for phones. 30 seconds is enough.", "Went into round 2"],
    ]);
    expect(html).toContain("Length not 60 30 seconds Shape not 16:9, wide 9:16, tall Voice Calm");
  });

  test("before there is anything to judge he sees his idea, and each sketch in its place", () => {
    const wait = page("begun.intent");
    expect(wait).toContain("A video about why good bread takes thirty hours.</h1>");
    expect(read(wait)).toContain("The Director is reading it. One to three minutes.");
    expect(read(wait)).toContain("The Director works on your idea");
    expect(read(wait)).toContain("Ask, or say what to change");
    const drawn = page("begun-drawn.intent");
    expect(drawn.match(/aria-current|media\/begun-drawn\/tried/g)?.length).toBeGreaterThan(2);
    // The one that came first stays first.
    expect(read(drawn)).toMatch(/Beginning\s+Middle/);
  });

  test("with words alone it is a sheet to say yes to", () => {
    const html = page("words.intent");
    expect(html).toContain('class="paper"');
    expect(read(html)).toContain("Tall 9:16");
    expect(html).not.toMatch(/<button[^>]*key-yes[^>]*disabled=""/);
    expect(html).toContain('title="Yes goes on to Explore."');
  });

  test("what was sent stays, with where it was said and who understood what", () => {
    // A step the film has left is looked back at: what he chose, his words, and the way on.
    const back = read(page("plan.intent"));
    expect(back).toContain("You look back at Intent");
    expect(back).toContain("You chose The dough Your pick");
    // The panel of the step stands beside, with his words and where they were.
    expect(back).toContain("You and the team, Intent");
    expect(back).toContain("on all of it The dough. But let the baker have the last word.");
    // That nothing changes is said once, by the page.
    expect(back.match(/Nothing changes here\./g)).toHaveLength(1);
    expect(back).toContain("Back to Film Plan");
    expect(page("plan.intent")).not.toContain("<textarea");
    const chat = read(page("plan.explore"));
    expect(chat).toContain("A. The clock with no hands Your pick");
    expect(chat).toContain("yeah the clock one, that&#x27;s it");
    expect(read(page("again.intent"))).toContain("You brought it");
    // Sent, and said so at once on the box.
    expect(read(page("asked.plan"))).toContain("3 comments sent See it");
  });

  test("looking back, the closed bar counts his comments, or is the way on alone", () => {
    const closed = (held: number) =>
      renderToStaticMarkup(
        <Box
          {...{ bar: undefined, detail: detailOf("plan"), step: "intent", held, unsent: 0 }}
          {...{ news: undefined, sent: undefined, arrived: undefined, trouble: undefined }}
          {...{ suggest: undefined, question: undefined }}
          {...{ asks: "Ask", written: "", back: true, opener: { current: null }, look() {} }}
          keys={[{ label: "Back to Film Plan", onPress() {}, tone: "light" }]}
        />,
      );
    expect(read(closed(2))).toMatch(/^ What you said here 2 comments Back to Film Plan $/);
    expect(read(closed(1))).toContain("1 comment Back");
    expect(closed(1)).not.toContain("data-alone");
    expect(read(closed(0))).toMatch(/^ Back to Film Plan $/);
    expect(closed(0)).toContain("data-alone");
  });

  test("shown again, it says what was asked and what came of it", () => {
    expect(read(page("again.plan"))).toContain("1 comment is answered See it");
    const [first] = threadOf({ detail: detailOf("again"), step: "plan" });
    expect(first?.comments[0]).toMatchObject({
      where: "on Row 7",
      state: "answered",
      what: "Four seconds now, it was six.",
    });
  });

  test("an answer by name wins over the reply, and a comment with neither says only so", () => {
    const detail = structuredClone(detailOf("again"));
    const shown = detail.gates.find(({ gate }) => gate.stage === "plan")?.submission?.shown;
    if (!shown) throw new Error("no plan");
    shown.sheet.came = [{ note: "n-2", done: false, what: "Kept", why: "It reads as one." }];
    shown.sheet.own = ["The oven is warmer."];
    const rounds = threadOf({ detail, step: "plan" });
    expect(rounds[0]?.comments[1]).toMatchObject({ state: "notdone", why: "It reads as one." });
    expect(rounds[0]?.comments[2]?.went).toBe("Went into round 2");
    expect(rounds.at(-1)?.own).toEqual(["The oven is warmer."]);
    expect(cameLine(rounds)).toBe("2 comments are answered");
  });

  test("a new round begins at the first second that was changed for him", () => {
    const came = (note: string, done: boolean, time?: number) => ({
      ...{ note, done, what: "x" },
      ...(time === undefined ? {} : { at: { time } }),
    });
    const say = "x";
    expect(firstChange({ say, came: [came("a", true, 8.1), came("b", true, 3)] })).toBe(3);
    // What was not done changed nothing, and one without a second names no place.
    expect(firstChange({ say, came: [came("a", false, 1), came("b", true)] })).toBeUndefined();
    expect(firstChange({ say })).toBeUndefined();
  });

  test("without an answer a comment says where it went, and never that it is done", () => {
    // His pick and his yes ended the step: nobody wrote what became of the words.
    const [own] = threadOf({ detail: detailOf("plan"), step: "intent" });
    expect(own?.comments.map(({ state, went }) => [state, went])).toEqual([
      ["went", "Went with your yes"],
    ]);
    // To the team, on no round, while the second one was made: it went into that one.
    const detail = structuredClone(detailOf("again"));
    const [first] = detail.notes;
    const at = detail.decisions.find(({ gate_id }) => gate_id === "again.plan")?.decision.at;
    if (!first || !at) throw new Error("no note");
    const { reply: _, ...note } = first;
    const read = new Date(Date.parse(at) + 1000).toISOString();
    detail.notes = [{ ...note, id: "n-9", to: "team", read, where: { at: { step: "plan" } } }];
    const comments = threadOf({ detail, step: "plan" }).flatMap((one) =>
      one.comments.map(({ key, went }) => ({ round: one.round, key, went })),
    );
    expect(comments).toContainEqual({ round: 2, key: "n-9", went: "Went into round 2" });
  });

  test("the way the Director suggests is the one in front, so a yes takes that one", () => {
    const detail = structuredClone(detailOf("ways"));
    const explore = detail.gates.find(({ gate }) => gate.gate_id === "ways.explore");
    const second = explore?.submission?.shown?.sheet.answers?.[1];
    if (!second) throw new Error("no second way");
    second.suggested = true;
    expect(read(page("ways.explore", detail))).toContain("Yes, B");
  });

  test("words that went with his answer and came back as a note are said once", () => {
    const detail = structuredClone(detailOf("again"));
    const [first] = detail.notes;
    if (!first) throw new Error("no note");
    detail.notes.push({
      ...first,
      id: "w-1",
      text: "The middle is slow. Get the child in earlier.",
    });
    const texts = threadOf({ detail, step: "plan" })[0]?.comments.map(({ text }) => text);
    expect(texts?.filter((one) => one.startsWith("The middle"))).toHaveLength(1);
  });

  test("explore names its two places, and a find has its comments counted", () => {
    const html = page("ways.explore");
    expect(html).toMatch(/data-spot="ways" aria-current="page"/);
    expect(read(html)).toContain("Yes, A");
    // While the team looks there is nothing to choose, and it says so.
    expect(page("looking.explore")).toMatch(/data-spot="ways" disabled=""/);
    expect(read(page("looking.explore"))).toContain("Ways not ready yet");
    const detail = structuredClone(detailOf("ways"));
    const [note] = detailOf("again").notes;
    if (!note) throw new Error("no note");
    const { reply: _, ...said } = note;
    detail.notes = ["n-7", "n-8"].map((id) => ({
      ...{ ...said, id, text: `Slower, ${id}` },
      where: { at: { step: "explore", find: "window" } },
    }));
    expect(onFinds(threadOf({ detail, step: "explore" })).get("window")).toBe(2);
  });

  test("a step that is not there says so", () => {
    const html = read(page("ways.plan"));
    expect(html).toContain("Film Plan is not here yet");
    // Another step waits, so the bar leads there and takes no yes here.
    expect(html).toContain("Ask, or comment Go to Explore");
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
    // The film ends with a yes, and words from before go along with it.
    expect(yesWords("cut", { say: "", file: "film.mp4" }, draft())).toBe("The film is done");
    expect(yesWords("looks", ways, draft({ pick: "b" }))).toBe("Yes, this one");
    const changed = { ...whole("Tall"), was: "Wide" };
    expect(yes({ marks: [changed] })).toBe("Yes, with 1 change");
    // With words of his the notes are sent first, and the yes stands beside.
    expect(yes({ marks: [changed, ...marks] })).toBe("Yes, with my comments");
    expect(yes({}, "explore")).toBe("Yes, plan the film");
    expect(yes({ marks })).toBe("Yes, with my comments");
    expect(yes({ writing: whole("Only this.") })).toBe("Yes, with my comments");
  });

  test("under the yes stands where the film goes with his comments", () => {
    expect(goesOn("explore", three, 1)).toBe("On to the Film Plan, they keep it in mind");
    expect(goesOn("intent", three, 3)).toBe("On to Explore, they keep them in mind");
    // Two buttons stand together only where something waits: one alone needs no words under it.
    const send = {
      label: "Send 1 comment",
      onPress() {},
      tone: "go" as const,
      under: "It changes",
    };
    const yes = { label: "Yes", onPress() {}, tone: "plain" as const, className: "key-yes" };
    expect(renderToStaticMarkup(<Keys keys={[send, yes]} />)).toContain(">It changes<");
    expect(renderToStaticMarkup(<Keys keys={[send]} />)).not.toContain("It changes");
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

  test("a short look without a sound has one row to play it, and one with a sound has all of it", () => {
    const player = (file: string) =>
      /<section class="player"[^>]*>/.exec(
        page(
          "plan.looks",
          watched("looks", { say: "One.", answers: [{ id: "a", title: "At once", file }] }),
        ),
      )?.[0];
    expect(player("b.mp4")).toContain("data-thin");
    expect(player("a.mp4")).not.toContain("data-thin");
  });

  test("looks play together, and their parts are not mixed until he asks", () => {
    const told = answers.map((one, i) =>
      i === 0
        ? { ...one, colours: ["#1f35f2", "#fbf0dc"], letters: "a.png", suggested: true as const }
        : one,
    );
    const html = page("plan.looks", watched("looks", { say: "Two.", answers: told }));
    expect(read(html)).toContain("Look A of two Suggested At once Dark, and then light.");
    expect(read(html)).toContain("This look, A");
    // Mixing is one of the panel's actions; the closed box has the comment and the yes.
    expect(read(html)).toContain("Ask, or comment This look, A");
    expect(html).toContain('<section class="player" aria-label="Look A"');
    expect(html).toContain('aria-label="B, Like a sunrise.');
    expect(html).not.toContain("mix-colours");
    expect(read(html)).not.toMatch(trade);
    const plain = page("plan.looks", watched("looks", { say: "Two.", answers, alsoMoment: true }));
    expect(read(plain)).toContain("Your pick settles two things: the look, and the big moment.");
    expect(read(plain)).not.toContain("Suggested");
  });

  test("what the Director doubts is said of the look that is large", () => {
    const doubts = ["It may look cheap.", "The end blurs."];
    const doubted = answers.map((one, i) => ({ ...one, weak: doubts[i] }));
    const html = read(page("plan.looks", watched("looks", { say: "Two.", answers: doubted })));
    expect(html).toContain("Not sure yet: It may look cheap.");
    expect(html).not.toContain("The end blurs.");
  });

  test("the Director's question stands over the yes, and without one there is no place for it", () => {
    const ask = "In which of the two worlds does the film live?";
    const asked = (sheet: Sheet, decided = false) => {
      const detail = watched("looks", sheet);
      if (decided) {
        const row = detail.gates.at(-1) as (typeof detail.gates)[number];
        const decision = { verdict: "approve" as const, pick: "a", at: "2026-12-31T10:00:00.000Z" };
        row.gate = { ...row.gate, status: "decided", decision } as typeof row.gate;
      }
      return page("plan.looks", detail);
    };
    const html = asked({ say: "Two.", ask, answers });
    expect(read(html)).toContain(`${ask} Ask, or comment This look, A`);
    expect(html.split(`<span dir="auto">${ask}`)).toHaveLength(2);
    expect(asked({ say: "Two.", answers })).not.toContain("box-ask");
    // It is answered: nothing is asked any more.
    expect(asked({ say: "Two.", ask, answers }, true)).not.toContain("box-ask");
  });

  test("before there is a look he sees the big moment of his plan", () => {
    const wait = (step: StepId, more: object = {}, moments = true, told: object = {}) => {
      const detail = { ...watched(step, { say: "" }), ...told };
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
    expect(read(bare)).toContain("Nobody works on it now. Write “go on” in Claude Code.");
    expect(bare).not.toContain("<img");
    // The program stopped the Director: why, and what to do.
    const who = { state: "unheard", since, host: "opencode", stopped: "Limit reached." };
    const stopped = read(wait("looks", { director: "resting", away: true }, true, { who }));
    expect(stopped).toContain("OpenCode says: “Limit reached.” Once that is solved,");
  });

  test("the film offers the round before, and no word of how it is made", () => {
    const sheet = { say: "The whole film.", file: "film.mp4" };
    const asked = [
      { time: 1, what: "Less to read", done: true },
      { time: 2, what: "Lighter honey", done: false, why: "Lighter looked like plastic." },
    ];
    const html = read(page("plan.cut", watched("cut", { ...sheet, asked }, true)));
    expect(html).toContain("Round 1 Round 2 Both");
    // What came of it is said on the box, and each one is in the panel.
    expect(html).toContain("1 comment is done, 1 not See it");
    expect(html).toContain("The film is done");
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
    // All pictures are there, and its player will say 0:42.
    expect(making({ making: { seconds: 42.3, of: 42.6 } })).not.toContain("one file");
    expect(making({ making: { seconds: 42.6, of: 42.6 } })).toContain(
      "42 of 42 seconds ready Now they become one file.",
    );
    expect(making({})).toContain("Ask, or say what to change");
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
    expect(nobody).toContain("Nobody works on your film now Write “go on” in Claude Code.");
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
      original: { path: "finished/Bread.mp4", bytes: 90e6, seconds: 42 },
      publish: { state: "making", done: 0.4, about: 31e6 },
      send: { path: "finished/Bread, small.mp4", bytes: 8.2e6 },
    };
    const html = page("plan.cut", detail);
    expect(read(html)).toContain(
      "Your film is done. Which file do you want? Original Best quality, to keep 90 MB " +
        "To publish Looks the same about 31 MB To send Smaller picture, for chats 8.2 MB",
    );
    expect(html).toMatch(/value="publish"[^>]*checked|checked[^>]*value="publish"/);
    expect(read(html)).toContain(
      "Export One video, 0:42, about 31 MB. Your original is always kept.",
    );
    expect(read(html)).toContain("You can still ask for one more change");
    // Neither the rounds nor the second yes: the film alone, and one line to play it.
    expect(html).not.toMatch(/key-yes|see-over|class="player"/);

    // One that came out no smaller is the film itself, and he reads so.
    const same = { path: "finished/Bread, to publish.mp4", bytes: 90e6 };
    detail.finished = { ...detail.finished, publish: same };
    expect(read(page("plan.cut", detail))).toContain(
      "Your film is small already, so this is the original.",
    );
    // Its file is gone: nothing is offered that is not there.
    delete detail.finished;
    expect(read(page("plan.cut", detail))).toContain("Its file is not in the folder of the film");
    expect(page("plan.cut", detail)).not.toContain(">Export<");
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

  test("the one key counts what waits", () => {
    expect(sendWords(3, 0)).toBe("Send 3 comments to the Director");
    expect(sendWords(1, 0)).toBe("Send 1 comment to the Director");
    expect(sendWords(0, 2)).toBe("Send 2 changes to the Director");
    expect(sendWords(1, 2)).toBe("Send 1 comment and 2 changes");
    expect(sendWords(3, 0, true)).toBe("Send 3 comments");
  });

  test("the time of a step is said while it runs, and calmly once it is over", () => {
    const at = "2026-12-30T10:00:00.000Z";
    const clock = { used: 600, limit: 1200, running: true, at };
    const later = (minutes: number) => Date.parse(at) + minutes * 60_000;
    expect(timeWords(clock, later(2))).toBe("About 8 minutes left");
    expect(timeWords(clock, later(10))).toBe("Taking longer than planned");
    expect(timeWords({ ...clock, running: false }, later(2))).toBeUndefined();
    expect(timeWords({ ...clock, limit: undefined }, later(2))).toBeUndefined();
    expect(timeWords(undefined, later(2))).toBeUndefined();
    const round = { used: 240, running: true, at, comments: true } as const;
    expect(timeWords(round, later(1))).toBe("5 minutes on your comments so far");
    const all = { used: 1020, rounds: 2 };
    expect(timeWords({ ...round, all }, later(1))).toBe(
      "18 minutes of work on this step, in 2 rounds",
    );
    expect(timeWords({ ...clock, running: false, all }, later(9))).toBe(
      "17 minutes of work on this step, in 2 rounds",
    );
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
    // Each comment is a note of its own, so that each can be answered by name.
    expect(sent).toEqual([
      { film: "three", text: "Yes.", at: { step: "intent" } },
      { film: "three", text: "Keep the window.", at },
      { film: "three", text: "And louder.", at: { step: "intent" } },
      ["three.intent", { verdict: "approve", pick: "dough" }],
    ]);
    expect(done).toEqual(["w1", "s", "w2"]);
  });
});
