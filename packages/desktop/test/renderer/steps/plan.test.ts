import { describe, expect, test } from "bun:test";
import { momentChanges, momentsNow, putMoment, type SheetMoment } from "@framevise/spec";
import { linesIn } from "../../../src/renderer/features/steps/plan/Board.tsx";
import { lay } from "../../../src/renderer/features/steps/plan/lay.ts";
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

describe("the moments on the board", () => {
  test.each([16 / 9, 9 / 16, 1, 4 / 5])(
    "fit in view in their order, three to twenty of %f",
    (ratio) => {
      for (const [w, h] of [
        [1016, 660],
        [650, 480],
        [440, 420],
      ] as const) {
        for (let n = 3; n <= 20; n++) {
          const big = Math.floor(n * 0.6);
          const places = lay(n, big, { w, h, ratio, gap: 12 });
          expect(places).toHaveLength(n);
          const small = places.filter((_, i) => i !== big).map((one) => one.h);
          expect(places[big]?.h).toBeGreaterThan(Math.max(...small) * 1.3);
          for (const [i, one] of places.entries()) {
            expect(one.x).toBeGreaterThanOrEqual(-0.01);
            expect(one.y).toBeGreaterThanOrEqual(-0.01);
            expect(one.x + one.w).toBeLessThanOrEqual(w + 0.01);
            expect(one.y + one.h).toBeLessThanOrEqual(h + 0.01);
            const last = places[i - 1];
            // Beside the one before it, or in a row under it.
            if (last) expect(one.x >= last.x + last.w || one.y >= last.y + last.h).toBe(true);
          }
        }
      }
    },
  );
});

test("the words of a moment stand between its sign and its name, three lines at most", () => {
  const at = (w: number, h: number) => ({ x: 0, y: 0, w, h });
  expect(linesIn(at(214, 380), "So it floats", true, true)).toBe(3);
  expect(linesIn(at(260, 146), "The fish", false, false)).toBe(3);
  expect(linesIn(at(260, 146), "So it floats, and all of them with it", true, true)).toBe(1);
  expect(linesIn(at(160, 90), "The fish", false, true)).toBe(0);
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
