/** A router on the Navigation API: what its handler waits for runs on the film's clock. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { covers } from "./mechanisms.ts";
import {
  app,
  click,
  DATA,
  done,
  enter,
  hold,
  html,
  link,
  record,
  recorded,
  same,
  server,
  skip,
  TAKES,
  visit,
} from "./pages.ts";

/** A router on the Navigation API whose handler runs `work`, and the same without the API. */
const routed = (work: string) => {
  const page = (wire: string) => `${link("/x")}<main id="m">root</main><script>
const work = async () => { ${work}; m.textContent = location.pathname; ${done("location.pathname")}; };
${wire}
</script>`;
  return {
    api: page(`navigation.addEventListener("navigate", (e) => {
  if (e.canIntercept) e.intercept({ handler: work });
});`),
    plain: page(
      `go.onclick = (e) => { e.preventDefault(); history.pushState(1, "", go.href); work(); };`,
    ),
  };
};

const WAITS = [
  ["a fetch", `await (await fetch("/data")).text()`],
  ["a timer", `await new Promise((next) => setTimeout(next, 200))`],
  ["a frame", `await new Promise((next) => requestAnimationFrame(next))`],
] as const;

describe(covers(
  ["router push with data", "page still loading"],
  "a router on the Navigation API",
), { skip }, () => {
  for (const [name, work] of WAITS) {
    test(`whose handler waits for ${name}`, async () => {
      const { api, plain } = routed(work);
      const files = (page: string) => ({ "index.html": html(page), "server.mjs": server(DATA) });
      const run = await recorded(files(api));
      const control = await same(files(plain), visit);
      assert.deepEqual(run.navigations, []);
      assert.deepEqual(run.said, ["/x"]);
      assert.equal(run.hashes.frames, control.hashes.frames);
    });
  }

  // A view transition ends on the browser's own clock, with or without a router, so the takes may
  // differ by a frame: what is asked of each is that it goes on through it.
  test("whose handler waits for a view transition, goes on once it has ended", async () => {
    const { api } = routed(`await document.startViewTransition(() => {}).finished`);
    const folder = app({ "index.html": html(api) });
    for (let takes = 0; takes < TAKES; takes++) {
      assert.deepEqual((await record(folder, visit)).said, ["/x"]);
    }
  });

  test("that takes over a form post", async () => {
    const body = `<form action="/x" method="post"><input id="q" name="q"></form><main id="m">root</main>
<script>navigation.addEventListener("navigate", (e) => {
  if (e.formData) e.intercept({ async handler() {
    await fetch("/data");
    m.textContent = e.formData.get("q"); ${done('e.formData.get("q")')};
  } });
});</script>`;
    const run = await recorded({ "index.html": html(body), "server.mjs": server(DATA) }, [
      ...click("#q"),
      enter("hi"),
      hold(600),
    ]);
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["hi"]);
  });

  test("with a precommitHandler", async () => {
    const body = `${link("/x")}<main id="m">root</main><script>
navigation.addEventListener("navigate", (e) => {
  if (e.canIntercept && e.cancelable) e.intercept({
    async precommitHandler() { await new Promise((next) => setTimeout(next, 200)); },
    handler() { m.textContent = location.pathname; ${done("location.pathname")}; },
  });
});</script>`;
    const run = await recorded({ "index.html": html(body) });
    assert.deepEqual(run.said, ["/x"]);
  });

  /** Routes as it boots, with a handler that waits for an answer and then for a timer. */
  const BOOT = `<main id="m">root</main><script>
navigation.addEventListener("navigate", (e) => {
  if (e.canIntercept) e.intercept({ async handler() {
    m.textContent = await (await fetch("/data")).text();
    await new Promise((next) => setTimeout(next, 100));
    ${done('"booted"')};
  } });
});
navigation.navigate("?home");
</script>`;

  test("routing while the first page boots", async () => {
    const run = await recorded({ "index.html": html(BOOT), "server.mjs": server(DATA) }, [
      hold(600),
    ]);
    assert.deepEqual(run.navigations, []);
    assert.equal(run.frame(run.frames - 2), run.frame(run.frames - 1));
  });

  test("routing while a page it came to boots", async () => {
    const run = await recorded({
      "index.html": html(link("two.html")),
      "two.html": html(BOOT, "#000"),
      "server.mjs": server(DATA),
    });
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
    assert.deepEqual(run.said, ["booted"]);
  });

  /** A link the router does not take, clicked while the handler of the one before still runs. */
  const during = (second: string) => `${link("/x")}${second}<script>
navigation.addEventListener("navigate", (e) => {
  if (!e.destination.url.endsWith("/x")) return;
  e.intercept({ async handler() {
    await new Promise((next) => setTimeout(next, 900));
    ${done('"routed"')};
  } });
});</script>`;

  test("is left by a link during a running handler", async () => {
    const run = await recorded(
      { "index.html": html(during(`<a id="on" href="two.html">on</a>`)) },
      [...click("#go"), ...click("#on"), hold(900)],
    );
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
    assert.deepEqual(run.said, []);
  });

  test("goes on through a download during a running handler", async () => {
    const run = await recorded(
      { "index.html": html(during(`<a id="on" href="a.csv">on</a>`)), "a.csv": "a,b" },
      [...click("#go"), ...click("#on"), hold(900)],
    );
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["routed"]);
  });
});
