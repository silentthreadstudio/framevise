/**
 * Takes of pages that go to other documents, against a real browser. Without the browser these are
 * skipped, and each says how to install it.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Tape, TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { covers } from "./mechanisms.ts";
import { app, click, html, type Logged, record, same, say, skip, TAKES } from "./pages.ts";

/** Black, and says what the clock and the pointer are like in a document that came after. */
const TWO = html(
  `<input id="q"><a id="back" href="/">home</a><script>
const load = performance.now();
const apart = Date.now() - load;
requestAnimationFrame(() => ${say(`{ load, apart, hover: !!document.querySelector(":hover") }`)});
q.oninput = () => ${say("q.value")};
</script>`,
  "#000",
);

const eight = (files: Record<string, string>, steps: TapeStep[], more: Partial<Tape> = {}) =>
  same(files, steps, more, TAKES);

describe(covers(
  ["link", "form post", "later navigation", "page still loading"],
  "a page that goes to another",
), { skip }, () => {
  const ways: [string, string, string][] = [
    ["a link", `<a id="go" href="two.html">go</a>`, "/two.html"],
    [
      "location.href",
      `<button id="go" onclick="location.href = 'two.html?by=script'">go</button>`,
      "/two.html?by=script",
    ],
    ["a redirect", `<a id="go" href="/moved">go</a>`, "/moved"],
  ];
  for (const [name, body, url] of ways) {
    test(`by ${name} shows it from the first frame after the click`, async () => {
      const run = await eight({ "index.html": html(body), "two.html": TWO }, click("#go"));
      assert.deepEqual(run.navigations, [["GET", url]]);
      const went = run.events.find((e) => e.kind === "navigate") as Logged;
      const clicked = run.events.find((e) => e.kind === "click") as Logged;
      // The mouse comes up 70 ms after it goes down: two frames at 30 a second.
      assert.equal(went.frame, clicked.frame + 2);
      assert.ok(went.t >= clicked.t);
      // The old page, not moving, until that frame; the new one, not moving either, from it.
      assert.notEqual(run.frame(went.frame - 1), run.frame(went.frame));
      assert.equal(run.frame(went.frame), run.frame(run.frames - 1));
      const [{ load, apart, hover }] = run.said;
      assert.ok(load > 1000, `the new page's clock reads ${load}`);
      assert.equal(apart, Date.parse("2026-01-01T12:00:00Z") + 599_000);
      assert.equal(hover, true, "the pointer is over the new page");
    });
  }

  test("by a timer during a hold shows it on the frame the timer had passed", async () => {
    const script = `<script>setTimeout(() => (location.href = "two.html"), 700);</script>`;
    const run = await eight({ "index.html": html(script), "two.html": TWO }, [
      { do: "hold", ms: 800 },
    ]);
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
    const [went] = run.events.filter((e) => e.kind === "navigate") as [Logged];
    // The page loads 500 ms before the first frame, so its timer is due 200 ms into the film.
    assert.equal(went.frame, 6);
    assert.notEqual(run.frame(5), run.frame(6));
    assert.equal(run.frame(6), run.frame(run.frames - 1));
  });

  test("asked between two frames is in before the next step meets the page", async () => {
    // At one frame a second the timer fires between frames, and the holds after it take none.
    const script = `<script>setTimeout(() => (location.href = "two.html"), 700);</script>`;
    const run = await eight(
      { "index.html": html(script), "two.html": TWO },
      [{ do: "hold", ms: 200 }, { do: "hold", ms: 100 }, ...click("#q"), { do: "hold", ms: 1000 }],
      { fps: 1 },
    );
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  });

  test("by location.reload() keeps the clock running on", async () => {
    const body = `<button id="go">go</button><script>
${say("[performance.now(), !!sessionStorage.again]")};
go.onclick = () => { sessionStorage.again = 1; location.reload(); };
</script>`;
    const run = await eight({ "index.html": html(body) }, click("#go"));
    assert.deepEqual(run.navigations, [["GET", "/"]]);
    const [[now, again]] = run.said;
    assert.equal(again, true);
    assert.ok(now > 1000, `the reloaded page's clock reads ${now}`);
  });

  const form = `<form action="/sent" method="post"><input id="a" name="a"><button id="go">go</button></form>`;
  for (const [name, steps] of [
    ["its button", [...click("#a"), { do: "type", text: "hi" }, ...click("#go")]],
    ["Enter", [...click("#a"), { do: "type", text: "hi\n" }, { do: "hold", ms: 200 }]],
  ] as [string, TapeStep[]][]) {
    test(`by a form sent with ${name}`, async () => {
      const run = await eight({ "index.html": html(form) }, steps);
      assert.deepEqual(run.navigations, [["POST", "/sent"]]);
      assert.deepEqual(run.said, ["hi"]);
    });
  }

  test("by back and forward", async () => {
    const two = html(
      `<button id="go" onclick="history.back()">back</button><script>
sessionStorage.seen = +(sessionStorage.seen || 0) + 1;
</script>`,
      "#000",
    );
    const one = html(`<button id="go">go</button><script>
go.onclick = () => (sessionStorage.seen ? history.forward() : (location.href = "two.html"));
${say("+(sessionStorage.seen || 0)")};
</script>`);
    const run = await eight(
      { "index.html": one, "two.html": two },
      [click("#go"), click("#go"), click("#go")].flat(),
    );
    assert.deepEqual(run.navigations, [
      ["GET", "/two.html"],
      ["GET", "/"],
      ["GET", "/two.html"],
    ]);
  });

  test("by back and forward inside one document, and not past its first page", async () => {
    const body = `<button id="go">go</button><script>
let n = 0;
go.onclick = () => {
  n += 1;
  if (n === 1) { history.back(); history.pushState(1, "", "?pushed"); }
  if (n === 2) history.back();
  if (n === 3) history.go(1);
};
onpopstate = () => { document.body.style.background = location.search ? "#000" : "#777"; ${say("location.search")}; };
</script>`;
    const run = await eight(
      { "index.html": html(body) },
      [click("#go"), click("#go"), click("#go")].flat(),
    );
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["", "?pushed"]);
  });

  test("by a link to an anchor scrolls, and is no navigation", async () => {
    const body = `<a id="go" href="#far">go</a><div style="height:3000px"></div><p id="far">far</p>`;
    const run = await eight({ "index.html": html(body) }, click("#go"));
    assert.deepEqual(run.navigations, []);
    assert.notEqual(run.frame(0), run.frame(run.frames - 1));
  });

  test("that the page's own handler keeps is no navigation", async () => {
    const body = `${form}<a id="link" href="two.html">link</a><script>
document.querySelector("form").onsubmit = (event) => event.preventDefault();
link.onclick = (event) => event.preventDefault();
</script>`;
    const run = await eight({ "index.html": html(body) }, [click("#go"), click("#link")].flat());
    assert.deepEqual(run.navigations, []);
  });

  const sends: [string, string][] = [
    ["a script", `<script>location.replace("two.html")</script>`],
    ["a refresh of no delay", `<meta http-equiv="refresh" content="0;url=two.html">`],
  ];
  for (const [name, on] of sends) {
    test(`at once, by ${name} of the page it came to, shows where it stops`, async () => {
      const files = {
        "index.html": html(`<a id="go" href="on.html">go</a>`),
        "on.html": html(on, "#777"),
        "two.html": TWO,
      };
      const run = await eight(files, click("#go"));
      assert.deepEqual(run.navigations, [
        ["GET", "/on.html"],
        ["GET", "/two.html"],
      ]);
      const [first, second] = run.events.filter((e) => e.kind === "navigate") as Logged[];
      assert.equal(first?.frame, second?.frame);
      assert.equal(run.frame(second?.frame ?? 0), run.frame(run.frames - 1));
    });

    test(`at once, by ${name} of the first page, is filmed from where it stops`, async () => {
      const run = await eight({ "index.html": html(on), "two.html": TWO }, [
        { do: "hold", ms: 100 },
      ]);
      // One line, since it left the address the take opened.
      assert.deepEqual(run.navigations, [["GET", "/"]]);
      assert.equal(run.events.find((e) => e.kind === "navigate")?.shown, "/two.html");
      assert.equal(run.frame(0), run.frame(run.frames - 1));
      assert.equal(run.said.length, 0, "what a page sends as it first loads is not logged");
    });
  }

  test("types into the new document once it is clicked", async () => {
    const files = { "index.html": html(`<a id="go" href="two.html">go</a>`), "two.html": TWO };
    const run = await eight(files, [...click("#go"), ...click("#q"), { do: "type", text: "ab" }]);
    assert.deepEqual(run.said.slice(1), ["a", "ab"]);
  });

  test("drops what the old page waits for, and times what the new one sends", async () => {
    const files = {
      "index.html": html(`<button id="go">go</button><script>
go.onclick = () => {
  for (const url of ["/old?timed", "/old?now"]) fetch(url).then(() => (localStorage.leak = url));
  location.href = "two.html";
};
</script>`),
      // The load of this page waits for both answers: one comes at once, one in film time.
      "two.html": html(
        `<script type="module">
await fetch("/new?now");
document.body.style.background = "#247";
await fetch("/new?timed");
document.body.style.background = "#000";
${say("String(localStorage.leak)")};
</script>`,
        "#777",
      ),
    };
    const run = await eight(files, [...click("#go"), { do: "hold", ms: 600 }], {
      answerMs: { "/old?timed": 100, "/new?timed": 300 },
    });
    assert.deepEqual(run.said, ["undefined"]);
    const sent = run.events.filter((e) => e.kind === "request");
    const end = (url: string) =>
      run.events.find(
        (e) => e.kind === "end" && e.request === sent.find((s) => s.url === url)?.id,
      ) as Logged;
    const [went] = run.events.filter((e) => e.kind === "navigate") as [Logged];
    for (const url of ["/old?timed", "/old?now"]) {
      assert.deepEqual([end(url).outcome, end(url).frame], ["aborted", went.frame], url);
    }
    assert.equal(end("/new?now").frame, went.frame);
    // 300 ms at 30 frames a second.
    assert.equal(end("/new?timed").frame, went.frame + 9);
    assert.notEqual(run.frame(went.frame + 8), run.frame(went.frame + 9));
  });
});

describe(covers(
  ["new window refused", "whole window refused", "refusal"],
  "a page that would leave the take",
), { skip }, () => {
  const refused = async (body: string) => {
    const folder = app({ "index.html": html(body), "two.html": TWO });
    return record(folder, click("#go")).then(
      () => assert.fail("the take was recorded"),
      (error: Error) => error.message,
    );
  };

  for (const [name, body] of [
    ["a link", `<a id="go" href="two.html" target="_blank">go</a>`],
    ["a form", `<form action="two.html" target="_blank"><button id="go">go</button></form>`],
  ] as const) {
    test(`for a new window by ${name} is refused, with what to change`, async () => {
      assert.match(
        await refused(body),
        /^step \d \(click\): the page opened a new window for \/two\.html\??; .* target="_blank" in app\/$/,
      );
    });
  }

  test("for another site in a new window is always refused in the same words", async () => {
    const body = `<a id="go" href="https://example.com/x" target="_blank">go</a>`;
    const said = [await refused(body), await refused(body), await refused(body)];
    assert.match(said[0] ?? "", /^step 3 \(click\): the page opened a new window for \/x; /);
    assert.equal(new Set(said).size, 1);
  });

  test("over the whole window is refused by name", async () => {
    assert.match(
      await refused(`<a id="go" href="two.html" target="_top">go</a>`),
      /^step \d \(click\): the page asked to load \/two\.html over the whole window/,
    );
  });

  test("for another site is blocked and named", async () => {
    assert.match(
      await refused(`<a id="go" href="https://example.com/away">go</a>`),
      /^step \d \(click\): blocked a request to https:\/\/example\.com\/away$/,
    );
  });
});
