/**
 * One case for each way the navigation code works, two takes each: enough to see two takes with the
 * same bytes. The *.matrix.ts files hold every case at eight takes, and `test:matrix` runs them.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  app,
  assertSameLag,
  BLACK,
  button,
  click,
  DATA,
  done,
  enter,
  hold,
  html,
  link,
  record,
  same,
  server,
  skip,
  visit,
} from "./pages.ts";

const twice = (files: Record<string, string>, steps = visit) =>
  same({ "two.html": BLACK, ...files }, steps);

const form = (method: string) =>
  html(`<form method="${method}" action="two.html"><input id="q" name="a"></form>`);
const sent = [...click("#q"), enter("x"), hold(600)];

const SHORT: Record<string, () => Promise<void>> = {
  link: async () => {
    const run = await twice({ "index.html": html(link("two.html")) });
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  },

  "form post": async () => {
    const run = await twice({ "index.html": form("post") }, sent);
    assert.deepEqual(run.navigations, [["POST", "/two.html"]]);
    assert.deepEqual(run.said, ["x"]);
  },

  "form get": async () => {
    const run = await twice({ "index.html": form("get") }, sent);
    assert.deepEqual(run.navigations, [["GET", "/two.html?a=x"]]);
  },

  "back link": async () => {
    const back = `<a id="b" href="javascript:history.back()">back</a>`;
    const run = await twice(
      { "index.html": html(link("two.html")), "two.html": html(back, "#000") },
      [...click("#go"), ...click("#b")],
    );
    assert.equal(run.navigations.length, 2);
    assertSameLag(run.events);
  },

  "router push with data": async () => {
    const page = `${link("/x")}<main id="m">root</main><script>
navigation.addEventListener("navigate", (e) => {
  if (e.canIntercept) e.intercept({ async handler() {
    m.textContent = await (await fetch("/data")).text(); ${done("location.pathname")};
  } });
});
</script>`;
    const run = await twice({ "index.html": html(page), "server.mjs": server(DATA) });
    assert.deepEqual(run.said, ["/x"]);
  },

  "later navigation": async () => {
    const body = button(`setTimeout(() => (location.href = "two.html"), 100)`);
    const run = await twice({ "index.html": html(body) });
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  },

  "cancelled form": async () => {
    const body = `<style>@keyframes m{to{margin-left:300px}} h1{animation:m 9s linear}</style><h1>moving</h1>
<form id="f" method="post" action="two.html"></form>
${button(`f.requestSubmit(); setTimeout(() => { ${done("'on'")}; }, 100)`)}
<script>navigation.addEventListener("navigate", (e) => e.preventDefault());</script>`;
    const run = await twice({ "index.html": html(body) });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["on"]);
  },

  "patched clock": async () => {
    const counter = (first: string) => ({
      "index.html": html(`<p id="v">0</p><script>${first}
let n = 0; setInterval(() => v.textContent = ++n, 100);</script>`),
    });
    const run = await twice(counter("performance.now = () => 0;"), [hold(300)]);
    const plain = await twice(counter(""), [hold(300)]);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  },

  leave: async () => {
    const run = await twice({ "index.html": html(link("two.html", "download")) });
    assert.deepEqual(run.navigations, []);
  },

  refusal: async () => {
    const folder = app({ "index.html": html(link("https://example.com/away")) });
    await assert.rejects(
      record(folder, visit),
      /^Error: step 3 \(click\): blocked a request to https:\/\/example\.com\/away$/,
    );
  },
};

describe("a page that goes on, or is refused", { skip }, () => {
  for (const [mechanism, run] of Object.entries(SHORT)) test(mechanism, run);
});

/** Every group of cases in the matrix, and what above stands for it. */
const MATRIX: Record<string, string[]> = {
  "to another document": ["link", "form post", "form get", "later navigation"],
  "a page that goes to another": ["link", "form post", "form get", "later navigation"],
  "a page that would leave the take": ["refusal"],
  "within the document": ["router push with data"],
  "a router on the Navigation API": ["router push with data"],
  "a step back asked for from a later task": ["back link"],
  "back and forward through the Navigation API": ["back link"],
  "a page with its own in place of the recorder's": ["patched clock"],
  "a form post the page does not let go": ["cancelled form"],
  "a navigation that is stopped or half made": ["cancelled form"],
  "what leaves the page in place": ["leave"],
  "a link to what the browser does not show": ["leave"],
  "a new window": ["leave"],
  "a document that no request brings": ["link"],
  "a page that goes on after its database answers": ["later navigation"],
  "what the new page was answered with": ["link", "refusal"],
  "what the take refuses": ["refusal"],
};

test("the matrix and the short set name the same mechanisms", () => {
  const groups = readdirSync(import.meta.dirname)
    .filter((name) => name.endsWith(".matrix.ts"))
    .flatMap((name) => {
      const text = readFileSync(join(import.meta.dirname, name), "utf8");
      return [...text.matchAll(/^describe\(\s*"([^"]+)"/gm)].map((found) => found[1] as string);
    });
  assert.deepEqual([...new Set(groups)].sort(), Object.keys(MATRIX).sort());
  const stood = [...new Set(Object.values(MATRIX).flat())].sort();
  assert.deepEqual(stood, Object.keys(SHORT).sort());
});
