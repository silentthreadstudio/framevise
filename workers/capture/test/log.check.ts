import assert from "node:assert/strict";
import { test } from "node:test";
import { Take } from "../src/take.ts";

/** A request or an `open`, by its address and where the page's count stood at it. */
type Asked = [kind: "request" | "open", url: string, sent: number];

/** The log of a frame whose lines reach the recorder in this order. */
const log = (arrival: (Asked | "navigate")[]) => {
  const take = new Take({} as never, {} as never, 30, "", [0, 0]);
  for (const line of arrival) {
    if (line === "navigate") take.event("navigate", { method: "GET", url: "/two" });
    else take.event(line[0], { method: "GET", url: line[1] }, line[2]);
  }
  return take.log().filter((line) => line.kind !== "end");
};

const orders = <T>(items: T[]): T[][] =>
  items.length === 0
    ? [[]]
    : items.flatMap((item, i) => orders(items.toSpliced(i, 1)).map((rest) => [item, ...rest]));

/** What every order of arrival of the lines on each side of a `navigate` is listed as. */
const listed = (before: Asked[], after: Asked[] = []) => {
  const logs = new Set<string>();
  for (const first of orders(before)) {
    for (const then of orders(after)) {
      logs.add(JSON.stringify(log(after.length > 0 ? [...first, "navigate", ...then] : first)));
    }
  }
  assert.equal(logs.size, 1);
  const [one] = [...logs] as [string];
  return (JSON.parse(one) as { id: string; url?: string }[]).map((l) => `${l.id} ${l.url}`);
};

test("every order of arrival gives one log, each open before the requests sent after it", () => {
  const sent: Asked[] = [
    ["request", "/c", 1],
    ["open", "/p", 2],
    ["request", "/a", 3],
    ["open", "/q", 4],
    ["open", "/r", 5],
    ["request", "/b", 6],
  ];
  // Requests are listed by address, so an open can stand before one sent before it.
  assert.deepEqual(listed(sent), [
    "open-1 /p",
    "request-1 /a",
    "open-2 /q",
    "open-3 /r",
    "request-2 /b",
    "request-3 /c",
  ]);
});

test("an open stays on its own side of a navigate, in every order of arrival", () => {
  const before: Asked[] = [
    ["open", "/p", 1],
    ["request", "/a", 2],
    ["open", "/q", 3],
  ];
  const after: Asked[] = [
    ["request", "/b", 4],
    ["open", "/r", 5],
  ];
  assert.deepEqual(listed(before, after), [
    "open-1 /p",
    "request-1 /a",
    "open-2 /q",
    "navigate-1 /two",
    "request-2 /b",
    "open-3 /r",
  ]);
});

test("two identical requests with an open between give one log in either order", () => {
  const sent: Asked[] = [
    ["request", "/t", 1],
    ["open", "/o", 2],
    ["request", "/t", 3],
  ];
  assert.deepEqual(listed(sent), ["request-1 /t", "open-1 /o", "request-2 /t"]);
});
