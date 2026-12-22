/**
 * A page that asks to go from a task it queued, and a page that puts its own in the place of what
 * the recorder reads and waits with: eight takes of each must be one.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { click, enter, html, recorded, same, say, server, skip } from "./pages.ts";

/** A page that shows, and says, what its clock read as it loaded: a step taken too many shows. */
const SHOWS = `<h1 id="v"></h1><script>const at = performance.now(); v.textContent = at; ${say("at")};</script>`;

/**
 * Every document comes as long after its click as every other: a step of the clock taken before
 * the browser has named the navigation shows here, also when all the takes have it.
 */
const assertSameLag = (events: { kind: string; t: number }[]) => {
  let clicked = 0;
  const lags: string[] = [];
  for (const { kind, t } of events) {
    if (kind === "click") clicked = t;
    if (kind === "navigate") lags.push((t - clicked).toFixed(3));
  }
  assert.equal(new Set(lags).size, 1, lags.join(" "));
};

/** To the second page and back by `back`, three times over. */
const bothWays = async (back: string) => {
  const run = await recorded(
    {
      "index.html": html(`<a id="go" href="two.html">go</a>${SHOWS}`),
      "two.html": html(`${back}${SHOWS}`, "#dfd"),
    },
    [0, 1, 2].flatMap(() => [...click("#go"), ...click("#b")]),
  );
  assert.equal(run.navigations.length, 6);
  assertSameLag(run.events);
};

describe("a step back asked for from a later task", { skip }, () => {
  for (const [name, back] of [
    ["a javascript: link", `<a id="b" href="javascript:history.back()">back</a>`],
    [
      "a javascript: link, on a page that asks before it is left",
      `<a id="b" href="javascript:history.go(-1)">back</a>
<script>addEventListener("beforeunload", () => {});</script>`,
    ],
    [
      "a javascript: link to the Navigation API",
      `<a id="b" href="javascript:void navigation.back()">back</a>`,
    ],
    [
      "a message the page sends itself",
      `<button id="b" onclick="postMessage(1, '*')">back</button>
<script>onmessage = () => history.back();</script>`,
    ],
  ] as const) {
    test(`by ${name}`, () => bothWays(back));
  }

  test("by a shop's back link, after a form post and its redirect", async () => {
    const run = await recorded(
      {
        "index.html": html(`<a id="go" href="/item">shop</a>`),
        "server.mjs":
          server(`if (pathname === "/item") return html("<form method=post action=/add><button id=add style='width:200px;height:60px'>add</button></form>");
  if (pathname === "/add") return new Response(null, { status: 302, headers: { location: "/cart" } });
  if (pathname === "/cart") return html("<a id=back style='display:block;height:60px' href='javascript:history.back()'>back</a>");`),
      },
      [...click("#go"), ...click("#add"), ...click("#back"), ...click("#add"), ...click("#back")],
    );
    assert.equal(run.navigations.length, 5);
    assertSameLag(run.events);
  });

  test("by form.submit() with a pushState after it", async () => {
    const body = `<form id="f" action="two.html"><input name="a"></form><button id="go">go</button>
<script>go.onclick = () => { f.submit(); history.pushState({}, "", "?p"); };</script>`;
    const run = await recorded({ "index.html": html(body) });
    assert.deepEqual(run.navigations, [["GET", "/two.html?a="]]);
  });

  test("by a javascript: link that sends a form", async () => {
    const body = `<form id="f" method="post" action="two.html"></form>
<a id="go" href="javascript:f.submit()">go</a>`;
    const run = await recorded({ "index.html": html(body) });
    assert.deepEqual(run.navigations, [["POST", "/two.html"]]);
  });
});

describe("a page with its own in place of the recorder's", { skip }, () => {
  /** Counts on the film's clock, so that a clock moved too far shows in the frames. */
  const counter = (first: string) =>
    html(`<input id="a"><p id="v">0</p><script>${first}
let n = 0; setInterval(() => v.textContent = ++n, 100);
a.oninput = () => fetch("/r?" + a.value.length);</script>`);
  const steps: TapeStep[] = [...click("#a"), enter("hi"), { do: "hold", ms: 300 }];

  for (const [name, first] of [
    ["a performance.now that stands", "performance.now = () => 0;"],
    [
      "a performance.now counted from its own start",
      "const real = performance.now.bind(performance); const t0 = real(); performance.now = () => real() - t0;",
    ],
    ["its own performance", "window.performance = { now: () => 0 };"],
  ] as const) {
    test(`with ${name}, shows what it shows without`, async () => {
      const run = await recorded({ "index.html": counter(first) }, steps);
      const plain = await same({ "index.html": counter("") }, steps);
      assert.equal(run.hashes.frames, plain.hashes.frames);
    });
  }

  // No timer here: the driver's own clock posts its tasks on the page's channel.
  test("with a MessageChannel that carries nothing, goes on", async () => {
    const page = `<input id="a"><script>
window.MessageChannel = class { port1 = {}; port2 = { postMessage() {} }; };
a.oninput = () => fetch("/r?" + a.value.length);
</script>`;
    const run = await recorded({ "index.html": html(page) }, steps);
    assert.equal(run.events.filter((e) => e.kind === "request").length, 2);
  });
});
