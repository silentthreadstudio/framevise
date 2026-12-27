import { describe, expect, test } from "bun:test";
import type { Decision, RoomFilmResponse, RoomGate, Sheet, StepId } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { FilmList } from "../../../src/renderer/features/films/index.ts";
import { StepView, stepOf } from "../../../src/renderer/features/steps/index.ts";
import {
  answered,
  kindOf,
  missing,
  onYes,
  placeOf,
  sourceOf,
  spotOf,
} from "../../../src/renderer/features/steps/model.ts";
import { createRoomClient, type RoomClient } from "../../../src/renderer/shared/engine/index.ts";
import {
  type Draft,
  type Mark,
  moveAside,
  settle,
  stampOf,
  writeMark,
  writePin,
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
    expect(html).toContain("Who tells it?</h1>");
    for (const title of ["The baker", "The dough", "The street"]) expect(html).toContain(title);
    expect(html).toMatch(/<button[^>]*class="primary reply-yes"[^>]*disabled=""/);
    expect(read(html)).toContain("Pick one, or say in your own words what you want.");
  });

  test("with words alone it is a sheet to say yes to", () => {
    const html = page("words.intent");
    expect(html).toContain('class="paper"');
    expect(read(html)).toContain("Tall 9:16");
    expect(html).not.toMatch(/<button[^>]*reply-yes[^>]*disabled=""/);
    expect(read(html)).toContain("Yes goes on to Explore.");
  });

  test("what was sent stays, with where it was said and who understood what", () => {
    expect(read(page("plan.intent"))).toContain("You said yes in the app");
    expect(read(page("plan.intent"))).toContain("You picked: The dough");
    const chat = read(page("plan.explore"));
    expect(chat).toContain("You said yes in the chat");
    expect(chat).toContain("The Director understood: The clock with no hands");
    expect(chat).toContain("yeah the clock one, that&#x27;s it");
    expect(read(page("again.intent"))).toContain("You brought this along");
    const asked = read(page("asked.plan"));
    expect(asked).toContain("You asked for a change in the app");
    // The page of the plan, which names its rows, comes a moment later.
    expect(asked).toContain("Row 7 Too long. I am asleep before the dough is.");
  });

  test("shown again, it says what was asked and what came of it", () => {
    const html = read(page("again.plan"));
    expect(html).toContain("Round 2");
    expect(html).toContain("You asked: The middle is slow. Get the child in earlier.");
    expect(html).toContain("The Director: Four seconds now, it was six.");
  });

  test("a step that is not there says so, and leads to those that are", () => {
    const html = read(page("ways.plan"));
    expect(html).toContain("Film Plan is not here yet");
    expect(html).toContain("Other steps Intent Explore");
  });

  test("no word of the trade is on any of them", () => {
    const gates = all.flatMap(({ answer }) => answer.gates.map(({ gate }) => gate.gate_id));
    for (const gate of gates) {
      expect(read(page(gate))).not.toMatch(/\b(beat|gate|animatic|stage|submission|submitted)\b/i);
    }
  });
});

describe("the rules", () => {
  test("a look or a clip is picked by its picture: words alone leave open which one", () => {
    expect(missing(draft({ note: "Nice." }), 2, "looks").yes).toStartWith("Pick one");
    expect(missing(draft({ pick: "a" }), 2, "moment").yes).toBeUndefined();
    expect(missing(draft({ marks: [mark({})] }), 2, "moment").change).toBeUndefined();
  });

  test("a look that settles the big moment too says so, and goes on to the film", () => {
    expect(onYes("looks", { say: "x", alsoMoment: true })).toBe(
      "Yes settles the look and the big moment. The film comes next.",
    );
  });

  test("a yes needs a pick or words where there are answers; a change needs words or a note", () => {
    const at = { step: "intent", answer: "a" } as const;
    expect(missing(draft(), 0).yes).toBeUndefined();
    expect(missing(draft(), 3).yes).toBeDefined();
    expect(
      missing(draft({ note: "The first with the end of the second." }), 3).yes,
    ).toBeUndefined();
    expect(missing(draft({ pick: "a" }), 3).yes).toBeUndefined();
    expect(missing(draft({ pick: "a" }), 3).change).toBeDefined();
    expect(missing(draft({ pins: [{ at, text: " " }] }), 3).change).toBeDefined();
    expect(missing(draft({ pins: [{ at, text: "Older." }] }), 3).change).toBeUndefined();
  });

  test("a source opens only an address of the web, by its site's name", () => {
    expect(sourceOf("https://www.example.org/a")).toEqual({
      href: "https://www.example.org/a",
      site: "example.org",
    });
    expect(sourceOf("https://user:word@example.org/")).toBeUndefined();
    expect(sourceOf("file:///etc/hosts")).toBeUndefined();
  });

  test("what was found is told apart by its file", () => {
    const files = [
      { path: "a.mp3", kind: "audio" as const, bytes: 1 },
      { path: "b.TTF", kind: "other" as const, bytes: 1 },
    ];
    const kind = (file?: string) =>
      kindOf({ title: "t", line: "l", ...(file ? { file } : {}) }, files);
    expect([kind("a.mp3"), kind("b.TTF"), kind()]).toEqual(["sound", "font", "word"]);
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
        ...writePin(draft(), { step: "moment", answer: "cut" }, "All of it."),
        marks: [mark({ time: 2.1, region }), mark({ key: "m2", text: " " })],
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

  test("clips stand side by side, each with its sound, a pencil and its pick", () => {
    const html = read(
      page("plan.looks", watched("looks", { say: "Two.", answers, alsoMoment: true })),
    );
    expect(html).toContain("Your pick settles two things: the look, and the big moment.");
    expect(html).toContain("No sound of Like a sunrise");
    expect(html).toContain("Note on At once");
    expect(html).not.toMatch(trade);
  });

  test("the film offers the round before, and no word of how it is made", () => {
    const sheet = { say: "The whole film.", file: "film.mp4" };
    const html = read(page("plan.cut", watched("cut", sheet, true)));
    expect(html).toContain("Round 1 Round 2");
    expect(html).not.toMatch(trade);
    expect(read(page("plan.cut", watched("cut", sheet)))).not.toContain("Round 1");
  });

  test("after the last yes it takes notes and a change, and no second yes", () => {
    const detail = watched("cut", { say: "The whole film.", file: "film.mp4" });
    const at = detail.gates.length - 1;
    const row = detail.gates[at] as RoomGate;
    const { gate_id, stage } = row.gate;
    const decision: Decision = { verdict: "approve", at: "2026-12-20T19:42:10.000Z", from: "app" };
    detail.gates[at] = { ...row, gate: { gate_id, stage, status: "decided", decision } };
    detail.stage = null;
    const html = page("plan.cut", detail);
    expect(read(html)).toContain("The film is finished");
    expect(read(html)).toMatch(/You said yes in the app .* Change this/);
    expect(read(html)).toContain("Or drag on the picture to mark a place.");
    expect(html).not.toContain("reply-yes");
  });
});

describe("notes on an answer or a row", () => {
  const seven = { step: "plan", row: 7 } as const;

  test("there is one for each, and none once it is empty", () => {
    const once = writePin(draft(), seven, "Shorter.");
    const twice = writePin(once, seven, "Shorter, please.");
    expect(twice.pins).toEqual([{ at: seven, text: "Shorter, please." }]);
    expect(writePin(twice, seven, "").pins).toEqual([]);
  });

  test("another round moves them aside, with what they were on", () => {
    const written = writePin(draft({ on: "one", note: "Good." }), seven, "Shorter.");
    const moved = moveAside(written, "two");
    expect(moved.pins).toBeUndefined();
    expect(moved.earlier.map(({ text, at }) => ({ text, at }))).toEqual([
      { text: "Good.", at: undefined },
      { text: "Shorter.", at: seven },
    ]);
    expect(settle(written, "one").pins).toEqual(written.pins as NonNullable<Draft["pins"]>);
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
        ...writePin(draft({ pick: "dough", note: " Yes. " }), at, "Keep the window."),
        on: stampOf(detail, "three.intent"),
      },
      sent: (key) => done.push(key),
    });
    expect(sent).toEqual([
      { film: "three", text: "Keep the window.", at },
      ["three.intent", { verdict: "approve", note: "Yes.", pick: "dough" }],
    ]);
    expect(done).toEqual(["intent.answer-street"]);
  });
});
