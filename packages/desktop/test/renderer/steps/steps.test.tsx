import { describe, expect, test } from "bun:test";
import type { Decision, RoomFilmResponse } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { FilmList } from "../../../src/renderer/features/films/index.ts";
import { StepView, stepOf } from "../../../src/renderer/features/steps/index.ts";
import {
  answered,
  kindOf,
  missing,
  placeOf,
  sourceOf,
} from "../../../src/renderer/features/steps/model.ts";
import { createRoomClient, type RoomClient } from "../../../src/renderer/shared/engine/index.ts";
import {
  type Draft,
  moveAside,
  settle,
  stampOf,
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
    expect(html).toContain("Thirty Hours Intent Look at Intent");
    // With nothing waiting it still opens, to look back.
    expect(html).toContain("Thirty Hours Intent Open");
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
