import { describe, expect, test } from "bun:test";
import { momentChanges, momentsNow, putMoment, type SheetMoment } from "@framevise/spec";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  contrast,
  groundOf,
  type Rgb,
  wordsFor,
} from "../../../src/renderer/features/steps/parts/ground.ts";
import { Strip } from "../../../src/renderer/features/steps/parts/Strip.tsx";
import {
  doubts,
  headOf,
  newIn,
  readOf,
  songsOf,
} from "../../../src/renderer/features/steps/plan/facts.ts";
import {
  orderOf,
  reorder,
  tilesOf,
  undo,
} from "../../../src/renderer/features/steps/plan/order.ts";
import { heard, lead, long, wordsOf } from "../../../src/renderer/features/steps/plan/words.ts";
import {
  addNote,
  begin,
  type Draft,
  orderChanges,
} from "../../../src/renderer/shared/review/draft.ts";

const moments: SheetMoment[] = ["The rain", "The run", "It opens", "Dry"].map((title, i) => ({
  title,
  seconds: 3,
  file: `tried/plan-${i + 1}.svg`,
  see: `${title}, seen.`,
  ...(i === 2 ? { big: true as const } : {}),
}));
const draft: Draft = { on: "", notes: [], note: "", earlier: [] };

const rgb = (hex: string): Rgb =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;

/** A picture of 96 by 54, each pixel as `paint` says. */
function pixels(paint: (x: number, y: number) => Rgb) {
  const data = new Uint8ClampedArray(96 * 54 * 4);
  for (let y = 0; y < 54; y++) {
    for (let x = 0; x < 96; x++) data.set([...paint(x, y), 255], (y * 96 + x) * 4);
  }
  return data;
}

describe("the ground of a page", () => {
  test.each([
    ["light", [232, 232, 232], "light"],
    ["colourful", [47, 95, 208], "dark"],
    ["nearly black", [7, 7, 10], "dark"],
  ] as const)("is the edge of a %s picture, with words at 4.5 to 1", (_, edge, tone) => {
    // Something in the middle, which the edge does not care about.
    const made = groundOf(
      pixels((x, y) => (x > 30 && x < 60 && y > 20 && y < 40 ? [255, 90, 40] : edge)),
      96,
      54,
    );
    expect(made.even).toBe(true);
    expect(rgb(made.ground)).toEqual([...edge]);
    expect(made.tone).toBe(tone);
    for (const ink of [made.ink, made.mid, made.soft]) {
      expect(contrast(rgb(ink), rgb(made.ground))).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("is calm under a picture whose edge is uneven", () => {
    const made = groundOf(
      pixels((x, y) =>
        x < 48 ? (y < 27 ? [228, 87, 46] : [255, 201, 20]) : y < 27 ? [23, 190, 187] : [46, 40, 42],
      ),
      96,
      54,
    );
    expect(made.even).toBe(false);
    const [r, g, b] = rgb(made.ground);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(45);
    expect(contrast(rgb(made.soft), rgb(made.ground))).toBeGreaterThanOrEqual(4.5);
  });

  test("has words that can be read on any colour at all", () => {
    for (let r = 0; r < 256; r += 17) {
      for (let g = 0; g < 256; g += 17) {
        for (let b = 0; b < 256; b += 17) {
          const { ink, mid, soft } = wordsFor([r, g, b]);
          for (const one of [ink, mid, soft]) {
            expect(contrast(rgb(one), [r, g, b])).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});

describe("the strip", () => {
  test.each([4, 14])("has all %i parts in view, numbered, one of them chosen", (n) => {
    const html = renderToStaticMarkup(
      createElement(Strip, {
        label: "The parts of the film",
        parts: Array.from({ length: n }, (_, i) => ({ key: `m-${i + 1}`, label: `${i + 1}` })),
        chosen: "m-2",
        ratio: 9 / 16,
        onChoose: () => {},
      }),
    );
    expect(html.match(/role="tab"/g)).toHaveLength(n);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain(`<b>${n}</b>`);
  });
});

describe("the words of a part", () => {
  test("are one or two sentences, and what one hears up to its first turn", () => {
    expect(lead("At 10.2 it snaps. Then it rests. Then more.")).toBe(
      "At 10.2 it snaps. Then it rests.",
    );
    expect(lead(`${"A long sentence ".repeat(12)}ends. And one more.`)).not.toContain("And one");
    expect(heard("Two quick catches: a snap; the churn goes on.")).toBe(
      "Two quick catches: a snap",
    );
    expect(heard("Ticks multiply into a roar.")).toBe("Ticks multiply into a roar");
  });
});

describe("what he changed", () => {
  test("says in words what he changed of a part", () => {
    const put = putMoment(orderOf(draft, moments), 3, 0).map((one) =>
      "of" in one && one.of === 1 ? { ...one, seconds: 5 } : one,
    );
    const changes = momentChanges(moments, put);
    const words = tilesOf(moments, put).map((tile) => wordsOf(tile, changes));
    expect(words).toEqual([["Moved"], ["Longer"], [], []]);
    expect(long(1)).toBe("1 second");
    expect(long(3.5)).toBe("3.5 seconds");
  });
});

describe("what the page says of a plan", () => {
  test("takes the song from its row, with its name and kind apart", () => {
    const found = songsOf({
      say: "",
      rows: [
        { name: "Length", kind: "length", value: "30 seconds" },
        {
          ...{ name: "Song", value: "Kemet", line: "Afro groove", file: "a.wav" },
          others: [{ value: "Blue Sky — bright, ukulele", file: "b.wav" }],
        },
      ],
    });
    expect(found?.at).toBe(1);
    expect(found?.songs).toEqual([
      { value: "Kemet", name: "Kemet", line: "Afro groove", file: "a.wav" },
      {
        value: "Blue Sky — bright, ukulele",
        name: "Blue Sky",
        line: "bright, ukulele",
        file: "b.wav",
      },
    ]);
    expect(songsOf({ say: "", rows: [{ name: "Song", value: "None yet" }] })).toBeUndefined();
  });

  test("marks what the round before did not have, and only from a second round", () => {
    expect([...newIn(moments, undefined)]).toEqual([]);
    expect([...newIn(moments, moments.slice(0, 3))]).toEqual([4]);
  });

  test("puts the doubt on the part that it names, by its title or its second", () => {
    const [, second] = momentsNow(moments, orderOf(draft, moments));
    expect(second && doubts("The run may be too fast.", second)).toBe(true);
    expect(second && doubts("At 0:04 nothing happens.", second)).toBe(true);
    expect(second && doubts("The end is weak.", second)).toBe(false);
  });

  test("says parts until each has its drawing", () => {
    expect(headOf(9, 2)).toBe("Your film in nine parts");
    expect(headOf(9, 9)).toBe("Your film in nine drawings");
    const reads = { all: 9, drawn: 0, making: true, away: false, writes: true };
    expect(readOf(reads)).toContain("A drawing comes to each part");
    expect(readOf({ ...reads, away: true })).toBe("Nobody works on it now. Go on in the chat.");
  });
});

describe("his own order", () => {
  const plan = orderOf(draft, moments);

  test("is kept as changes, and each of them is taken back alone", () => {
    const moved = putMoment(plan, 3, 0);
    const gone = moved.filter((put) => !("of" in put && put.of === 2));
    const longer = gone.map((put) => ("of" in put && put.of === 1 ? { ...put, seconds: 5 } : put));
    const all = [...longer, { seconds: 2 }];
    const changes = momentChanges(moments, all);
    expect(changes.map(({ what }) => what).sort()).toEqual([
      "added",
      "moved",
      "removed",
      "seconds",
    ]);
    for (const change of changes) {
      const left = momentChanges(moments, undo(all, change)).map(({ what }) => what);
      expect(left).not.toContain(change.what);
      expect(left).toHaveLength(3);
    }
    const none = changes.reduce((order) => {
      const [next] = momentChanges(moments, order);
      return next ? undo(order, next) : order;
    }, all);
    expect(reorder({ ...draft }, moments, none)).toEqual(draft);
    // One he took out still has its place, so that he can bring it back.
    expect(tilesOf(moments, all).find(({ of }) => of === 2)?.at).toBeUndefined();
    expect(momentsNow(moments, all).map(({ at }) => at)).toEqual([0, 3, 8, 11]);
  });

  test("takes the words for one he added from the bar, and goes with his answer", () => {
    const with1 = reorder(draft, moments, [...plan, { seconds: 2 }]);
    const about = { at: { step: "plan" as const }, on: "the new moment", fresh: 1 };
    const typed = begin(with1, about, true);
    const said = addNote({
      ...typed,
      writing: { key: "k", ...about, ...typed.writing, text: " The sun \n comes " },
    });
    expect(said.notes).toEqual([]);
    expect(said.order?.put.at(-1)).toEqual({ seconds: 2, see: "The sun comes" });
    expect(orderChanges(said)).toHaveLength(1);
    expect(begin(said, about, true).writing?.text).toBe("The sun comes");
    // Taken back while he writes on it: his words stay, about the whole plan.
    const back = reorder(
      { ...typed, writing: { ...typed.writing, key: "k", ...about, text: "The sun" } },
      moments,
      plan,
    );
    expect(back.order).toBeUndefined();
    expect(back.writing).toMatchObject({ text: "The sun", at: { step: "plan" } });
    expect(back.writing?.fresh).toBeUndefined();
  });
});
