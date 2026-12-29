/** A note on one sketch of an intent is on that sketch, and is named by it. */
import { expect, test } from "bun:test";
import type { Sheet } from "@framevise/spec";
import { placeOf } from "../../../src/renderer/features/steps/model.ts";
import { isWhole } from "../../../src/renderer/shared/review/draft.ts";

const sheet: Sheet = {
  say: "A loaf.",
  pictures: [
    { title: "Beginning", file: "a.svg" },
    { title: "The middle", file: "b.svg" },
  ],
};

test("a note on a sketch says which, and is not on the whole film", () => {
  const at = { step: "intent" as const, picture: 2 };
  expect(placeOf(at, sheet, [])).toBe("The middle");
  expect(isWhole({ at })).toBe(false);
});
