/** A file that did not load is asked for again, with longer pauses, and at once when one changed. */
import { afterEach, expect, jest, test } from "bun:test";
import { askAgain, fileOf, pause, until } from "../../../src/renderer/shared/ui/loads.ts";

afterEach(() => {
  jest.useRealTimers();
});

/** The answers in the order they come; every one that is not `there` fails. */
function file(there: () => boolean) {
  let asked = 0;
  const load = async () => {
    asked++;
    if (!there()) throw new Error("not there");
    return "picture";
  };
  return { load, asked: () => asked };
}
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

test("the pauses grow, up to a longest one", () => {
  const all = [0, 1, 2, 3, 20].map(pause);
  expect(all).toEqual([400, 800, 1600, 3200, 15_000]);
});

test("it asks until the file is there, and then no more", async () => {
  jest.useFakeTimers();
  let saved = false;
  const { load, asked } = file(() => saved);
  const seen: string[] = [];
  const failed: number[] = [];
  until(
    load,
    (made) => seen.push(made),
    (tries) => failed.push(tries),
  );
  await settle();
  jest.advanceTimersByTime(400);
  await settle();
  expect([asked(), seen, failed]).toEqual([2, [], [1, 2]]);
  jest.advanceTimersByTime(700);
  await settle();
  expect(asked()).toBe(2);
  saved = true;
  jest.advanceTimersByTime(100);
  await settle();
  expect([asked(), seen]).toEqual([3, ["picture"]]);
  jest.advanceTimersByTime(60_000);
  expect(asked()).toBe(3);
});

test("a file that changed is asked for at once", async () => {
  jest.useFakeTimers();
  let saved = false;
  const { load, asked } = file(() => saved);
  const seen: string[] = [];
  until(load, (made) => seen.push(made));
  await settle();
  saved = true;
  askAgain();
  await settle();
  expect([asked(), seen]).toEqual([2, ["picture"]]);
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(asked()).toBe(2);
});

test("called off, it neither asks nor says", async () => {
  jest.useFakeTimers();
  const { load, asked } = file(() => false);
  until(load, () => {})();
  await settle();
  askAgain();
  jest.advanceTimersByTime(60_000);
  expect(asked()).toBe(1);
});

test("another version is the same file", () => {
  const at = "http://127.0.0.1:1/media/film/part.png";
  expect(fileOf(`${at}?token=a&rev=2`)).toBe(fileOf(`${at}?token=a&rev=1#t=2`));
});
