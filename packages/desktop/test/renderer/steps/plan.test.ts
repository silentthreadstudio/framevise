import { describe, expect, test } from "bun:test";
import { momentChanges, momentsNow, putMoment, type SheetMoment } from "@framevise/spec";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Board, long, wordsOf } from "../../../src/renderer/features/steps/plan/Board.tsx";
import {
  doubts,
  headOf,
  newIn,
  readOf,
  songsOf,
} from "../../../src/renderer/features/steps/plan/facts.ts";
import { GAP, gridOf } from "../../../src/renderer/features/steps/plan/grid.ts";
import {
  orderOf,
  reorder,
  tilesOf,
  undo,
} from "../../../src/renderer/features/steps/plan/order.ts";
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

describe("the storyboard", () => {
  test.each([16 / 9, 9 / 16, 1, 4 / 5])(
    "has drawings of one size, large enough to read, for 4 to 14 parts of %f",
    (ratio) => {
      for (const [w, h] of [
        [968, 660],
        [888, 620],
        [648, 560],
      ] as const) {
        for (let n = 4; n <= 14; n++) {
          const titles = Array.from({ length: n }, (_, i) => `The part number ${i + 1}`);
          const { columns, w: each } = gridOf(titles, { w, h, ratio });
          expect(columns).toBeGreaterThanOrEqual(1);
          expect(each).toBeGreaterThanOrEqual(ratio < 1 ? 124 : 168);
          expect(columns * each + GAP.x * (columns - 1)).toBeLessThanOrEqual(w);
        }
      }
    },
  );

  test("keeps every part in its place from card to drawing", () => {
    const grid = (drawn: number) =>
      renderToStaticMarkup(
        createElement(Board, {
          ...{ moments, order: orderOf(draft, moments), ratio: 16 / 9 },
          ...{ size: { w: 968, h: 700 }, fresh: new Set<number>(), lit: undefined, sounds: false },
          picture: (file: string) =>
            moments.findIndex((m) => m.file === file) < drawn ? file : undefined,
          ...{ notes: () => 0, onOpen: () => {}, onTry: () => {} },
        }),
      ).match(/<ul[^>]*>/)?.[0];
    expect(grid(0)).toContain("--columns");
    expect([grid(1), grid(3), grid(4)]).toEqual([grid(0), grid(0), grid(0)]);
  });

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
    expect(readOf(reads)).toContain("A drawing comes to each card");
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
