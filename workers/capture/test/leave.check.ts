/** What must hold across a change of page: old requests, cookies, and the page a step measures. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { app, click, html, link, record, same, say, server, skip } from "./pages.ts";

describe("across a change of page", { skip, concurrency: 3 }, () => {
  test("what the old page was still waiting for ends as aborted and is never given", async () => {
    // A `keepalive` request outlives its page, so the browser itself does not cancel it.
    const later = `<script>setTimeout(() => { ${say("document.cookie")}; }, 1200);</script>`;
    const files = {
      "index.html": html(`${link("two.html")}<script>
go.onclick = () => fetch("/slow", { keepalive: true });</script>`),
      "two.html": html(later),
      "server.mjs": server(
        `if (pathname === "/slow") return new Response("", { headers: { "set-cookie": "late=1; path=/" } });`,
      ),
    };
    const run = await record(app(files), [...click("#go"), { do: "hold", ms: 1500 }], {
      answerMs: { "/slow": 1000 },
    });
    const ends = run.events.filter((e) => e.kind === "end").map((e) => e.outcome);
    // The log says it was aborted, so nothing of it reaches the browser: not its cookie either.
    assert.deepEqual(ends, ["aborted", "answered"]);
    assert.deepEqual(run.said, [""]);
  });

  test("two cookies on one answer are both set, on a redirect's next page too", async () => {
    const two = (a: string, b: string) =>
      `{ headers: [["content-type", "text/html"], ["set-cookie", "${a}=1; path=/"], ["set-cookie", "${b}=1; path=/"]] }`;
    const read = `<script>${say("document.cookie.split('; ').sort()")}</script>`;
    const run = await same(
      {
        "index.html": html(link("/in")),
        "server.mjs": server(`
  if (pathname === "/in") return new Response(null, { status: 302, headers: [["location", "/home"], ["set-cookie", "a=1; path=/"], ["set-cookie", "b=1; path=/"]] });
  if (pathname === "/home") return new Response(${JSON.stringify(read)}, ${two("c", "d")});`),
      },
      click("#go"),
      {},
      1,
    );
    assert.deepEqual(run.said, [["a=1", "b=1", "c=1", "d=1"]]);
  });

  test("a step measures the page asked for since the last frame", async () => {
    // At one frame a second the timer fires between frames, and nothing takes a frame before the mark.
    const run = await record(
      app({
        "index.html": html(`<script>setTimeout(() => (location.href = "two.html"), 700);</script>`),
        "two.html": html(`<p id="two">two</p>`),
      }),
      [
        { do: "hold", ms: 200 },
        { do: "mark", name: "there", target: { page: "#two" } },
      ],
      { fps: 1 },
    );
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  });
});
