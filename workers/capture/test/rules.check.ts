/** The parts of the worker that need no browser. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { badAnswer, badStep } from "../src/capture.ts";
import { copyApp, overlaps } from "../src/folders.ts";
import { tree } from "../src/measure.ts";
import { along, keyGap, seeded } from "../src/rhythm.ts";
import { fileIn, unmark } from "../src/site.ts";
import { Take } from "../src/take.ts";

describe("a tape's steps", () => {
  test("an unknown step is named by its number", () => {
    const steps = [{ do: "click" }, { do: "swipe" }];
    assert.equal(badStep(steps), "step 2 (swipe): there is no such step");
  });

  test("a step with a wrong field is named with the field", () => {
    assert.match(badStep([{ do: "hold", ms: -1 }]) ?? "", /^step 1 \(hold\): ms: /);
  });

  test("good steps are not refused", () => {
    assert.equal(badStep([{ do: "click" }, { do: "hold", ms: 5 }]), undefined);
  });
});

describe("a tape's answer times", () => {
  test("a negative time is refused by its address", () => {
    assert.equal(
      badAnswer({ "/a": 5, "/find?q=c": -1 }),
      'answerMs "/find?q=c": -1 is not a whole number of milliseconds from 1 to 60000',
    );
  });

  test("an address that is not a path is refused", () => {
    assert.equal(
      badAnswer({ "find?q=c": 5 }),
      'answerMs "find?q=c": an address is a path and query, starting with /',
    );
  });

  test("anything but a table of addresses is refused in a sentence", () => {
    for (const answers of [5, "900", null, ["/a"]]) {
      assert.equal(
        badAnswer(answers),
        'answerMs: write it as addresses and their milliseconds, as {"/find?q=c": 900}',
      );
    }
  });

  test("good times, and no times, are not refused", () => {
    assert.equal(badAnswer({ "/find?q=c": 900 }), undefined);
    assert.equal(badAnswer(undefined), undefined);
  });
});

describe("rhythm", () => {
  test("a seed gives the same numbers again", () => {
    const [a, b] = [seeded(7), seeded(7)];
    assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  });

  test("a search box is typed slower than code, and indentation is two fast taps", () => {
    assert.ok(keyGap(seeded(1), "page", "a", "b") >= 140);
    assert.ok(keyGap(seeded(1), "editor", "a", "b") < 90);
    assert.equal(keyGap(seeded(1), "editor", " ", " "), 26);
  });

  test("a move starts and ends where it is told", () => {
    assert.deepEqual(along([0, 0], [100, 50], 0), [0, 0]);
    assert.deepEqual(along([0, 0], [100, 50], 1).map(Math.round), [100, 50]);
  });
});

test("the log is the same whatever order requests are announced and answered in", () => {
  const log = (urls: string[]) => {
    const none = undefined as never;
    const take = new Take(none, none, 30, "", [0, 0]);
    const ids = urls.map((url) => [url, take.event("request", { method: "GET", url }).id] as const);
    for (const [url, id] of ids.reverse()) {
      take.end(id, url === "/a" ? { outcome: "aborted" } : { outcome: "answered", status: 200 });
    }
    take.frame = 1;
    return take.log();
  };
  const once = log(["/b", "/a", "/c"]);
  assert.deepEqual(log(["/c", "/b", "/a"]), once);
  assert.deepEqual(
    once.map((e) => [e.id, e.url ?? e.request]),
    [
      ["request-1", "/a"],
      ["request-2", "/b"],
      ["request-3", "/c"],
      ["end-1", "request-1"],
      ["end-2", "request-2"],
      ["end-3", "request-3"],
    ],
  );
});

test("requests to one address are listed by method, outcome, status and frame of the end", () => {
  type End = Parameters<Take["end"]>[1];
  const ok: End = { outcome: "answered", status: 200 };
  // Method, how it ended and the frame that shows the end; all leave on frame 0 for one address.
  const sent: [string, End, number][] = [
    ["GET", { outcome: "failed" }, 0],
    ["GET", { outcome: "aborted" }, 0],
    ["GET", ok, 0],
    ["GET", ok, 1],
    ["GET", { outcome: "answered", status: 500 }, 0],
    ["POST", { outcome: "aborted" }, 0],
  ];
  const log = (announced: typeof sent) => {
    const none = undefined as never;
    const take = new Take(none, none, 30, "", [0, 0]);
    const ids = announced.map(([method]) => take.event("request", { method, url: "/a" }).id);
    for (const frame of [0, 1]) {
      take.frame = frame;
      for (const [i, [, end, shown]] of announced.entries()) {
        if (shown === frame) take.end(ids[i] as string, end);
      }
    }
    take.frame = 2;
    return take
      .log()
      .map((e) => [e.id, e.method ?? e.request, e.outcome, e.status, e.frame].join(" ").trim());
  };
  const listed = [
    "request-1 GET   0",
    "request-2 GET   0",
    "request-3 GET   0",
    "request-4 GET   0",
    "request-5 GET   0",
    "request-6 POST   0",
    "end-1 request-1 aborted  0",
    "end-2 request-2 answered 200 0",
    "end-3 request-4 answered 500 0",
    "end-4 request-5 failed  0",
    "end-5 request-6 aborted  0",
    "end-6 request-3 answered 200 1",
  ];
  assert.deepEqual(log(sent), listed);
  assert.deepEqual(log([...sent].reverse()), listed);
});

test("a request is logged at its frame's time, whenever it was announced", () => {
  const none = undefined as never;
  const take = new Take(none, none, 30, "", [0, 0]);
  take.frame = 24;
  for (const now of [770, 800]) {
    take.now = now;
    take.event("request", { method: "GET", url: "/a" });
  }
  take.frame = 25;
  assert.deepEqual(
    take.log().flatMap((e) => (e.kind === "request" ? [e.t] : [])),
    [0.8, 0.8],
  );
});

test("the recorder's mark comes off and leaves Accept as the page sent it", () => {
  for (const [sent, mark, seen] of [
    ["x-capture/sync", "sync", "*/*"],
    ["text/html, text/plain, x-capture/sent-12", "sent-12", "text/html, text/plain"],
    ["x-capture/sync, x-capture/apart-3", "apart-3", "x-capture/sync"],
    [", x-capture/sent-1", "sent-1", ""],
  ] as const) {
    const headers = new Headers({ accept: sent });
    assert.equal(unmark(headers), mark);
    assert.equal(headers.get("accept"), seen);
  }
  const plain = new Headers({ accept: "text/html" });
  assert.equal(unmark(plain), undefined);
  assert.equal(plain.get("accept"), "text/html");
});

test("memory counts the process and what it started, nothing else", () => {
  const table = "1 0 10\n20 1 100\n30 20 7\n40 30 3\n50 1 999\n";
  assert.deepEqual(
    tree(table, 20).map((p) => p.pid),
    [20, 30, 40],
  );
});

test("a path never leaves its folder", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "capture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "secret"), "x");
  writeFileSync(join(dir, "app", "index.html"), "x");
  symlinkSync(join(dir, "secret"), join(dir, "app", "link"));
  const app = join(dir, "app");
  assert.equal(fileIn(app, "/"), join(app, "index.html"));
  assert.equal(fileIn(app, "/%2e%2e%2fsecret"), undefined);
  assert.equal(fileIn(app, "/link"), undefined);
  assert.equal(fileIn(app, "/nothing"), undefined);
});

test("folders overlap when one holds the other, through links too", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "capture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "app"));
  symlinkSync(join(dir, "app"), join(dir, "alias"));
  assert.ok(overlaps(join(dir, "app"), join(dir, "alias", "new")));
  assert.ok(overlaps(join(dir, "app"), dir));
  assert.ok(!overlaps(join(dir, "app"), join(dir, "app-out")));
});

test("a copy's links point inside the copy, however the original spelled them", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "capture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [app, copy] = [join(dir, "app"), join(dir, "copy")];
  mkdirSync(join(app, "lib"), { recursive: true });
  mkdirSync(copy);
  writeFileSync(join(app, "real.js"), "x");
  symlinkSync(join(app, "real.js"), join(app, "lib", "absolute.js"));
  copyApp(app, copy);
  assert.equal(readlinkSync(join(copy, "lib", "absolute.js")), join("..", "real.js"));
});

test("links that lead round in a circle are refused by name", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "capture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [app, copy] = [join(dir, "app"), join(dir, "copy")];
  mkdirSync(join(app, "a"), { recursive: true });
  mkdirSync(join(app, "b"));
  mkdirSync(copy);
  symlinkSync(join("..", "b"), join(app, "a", "x"));
  symlinkSync(join("..", "a"), join(app, "b", "y"));
  assert.throws(() => copyApp(app, copy), /app\/(a\/x|b\/y) is a link that loops back on itself/);
});
