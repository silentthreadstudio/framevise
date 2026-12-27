import { expect, test } from "bun:test";
import { onwardFrom, type Was, wasAt } from "../../../src/renderer/features/steps/use-onward.ts";
import { films } from "./app/film.ts";

const detail = films().find(({ slug }) => slug === "ways")?.answer;
if (!detail) throw new Error("no film");
const from = (step: "intent" | "explore", was: Was, now: Was, writing = false) =>
  onwardFrom({ step, detail, writing }, was, now);
const team = (stage: string): Was => ({ stage, turn: "team" });

test("his yes leads on to the step the team has now, also from the chat", () => {
  const asked: Was = { stage: "explore", turn: "answer" };
  expect(from("explore", asked, team("plan"))).toBe("plan");
  // While he writes it is kept for when he is done.
  expect(from("explore", asked, team("plan"), true)).toBe("plan");
  // A change, a film that is finished, and one that went back lead nowhere.
  expect(from("explore", asked, team("explore"))).toBeUndefined();
  expect(from("explore", asked, { stage: null, turn: "change" })).toBeUndefined();
  expect(from("explore", asked, team("intent"))).toBeUndefined();
});

test("the step after the one on screen takes him along once it is ready", () => {
  const ready: Was = { stage: "plan", turn: "elsewhere" };
  expect(from("explore", team("plan"), ready)).toBe("plan");
  expect(from("explore", team("plan"), ready, true)).toBeUndefined();
  expect(from("explore", ready, ready)).toBeUndefined();
  expect(from("intent", team("plan"), ready)).toBeUndefined();
});

test("whose turn it is is read from the film", () => {
  expect(wasAt(detail, "ways.explore")).toEqual({ stage: "explore", turn: "answer" });
  expect(wasAt(detail, "ways.intent")).toEqual({ stage: "explore", turn: "elsewhere" });
});
