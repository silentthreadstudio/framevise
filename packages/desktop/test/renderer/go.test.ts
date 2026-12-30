import { expect, test } from "bun:test";
import { wayTo } from "../../src/renderer/app/go.ts";

test("a later step comes from the right, and an earlier one from the left", () => {
  expect(wayTo("first.plan", "first.moment")).toBe(1);
  expect(wayTo("first.moment", "first.intent")).toBe(-1);
});

test("a film is forward from all films, and all films are back", () => {
  expect(wayTo(null, "first.intent")).toBe(1);
  expect(wayTo("first.intent", null)).toBe(-1);
});

test("another film is never behind this one, whatever its step", () => {
  expect(wayTo("first.cut", "second.intent")).toBe(1);
});
