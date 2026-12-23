import assert from "node:assert/strict";
import { test } from "node:test";
import { Take } from "../src/take.ts";

/** The kinds of a frame's lines when what one handler asked for reaches the recorder in `order`. */
const listed = (order: ("request" | "open")[]) => {
  const take = new Take({} as never, {} as never, 30, "", [0, 0]);
  for (const kind of order) {
    // The page opened its window first and sent its request second.
    if (kind === "open") take.opened("https://example.com/", 1);
    else take.event("request", { method: "GET", url: "/r" }, 2);
  }
  return take.log().flatMap((line) => (line.kind === "end" ? [] : [line.kind]));
};

test("an open and a request are listed as the page made them, whichever arrives first", () => {
  assert.deepEqual(listed(["open", "request"]), ["open", "request"]);
  assert.deepEqual(listed(["request", "open"]), ["open", "request"]);
});
