/**
 * The ways an ordinary site moves, each recorded eight times over: the takes must be one. A wait is
 * for another document only; what a page does within its own runs on the film's clock. The routers
 * of the Navigation API and the cancelled posts are in the files beside this one, so that they run
 * side by side.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tracker } from "../src/navigation.ts";
import {
  app,
  BLACK,
  button,
  click,
  done,
  html,
  link,
  record,
  recorded,
  say,
  server,
  skip,
  TAKES,
  visit,
} from "./pages.ts";

/** Every take is refused, and in the same words. */
const refused = async (files: Record<string, string>) => {
  const folder = app({ "two.html": BLACK, ...files });
  const said: string[] = [];
  while (said.length < TAKES) {
    said.push(
      await record(folder, visit).then(
        () => assert.fail("the take was recorded"),
        (error: Error) => error.message,
      ),
    );
  }
  assert.equal(new Set(said).size, 1, said.join("\n"));
  return said[0] as string;
};

/** A router on `history`: links and `popstate`. */
const ROUTER = `<nav><a id="a" href="/x">x</a><a id="b" href="/y">y</a></nav>
<button id="back" onclick="history.back()">back</button><main id="m">root</main><script>
const show = () => { m.textContent = location.pathname; ${say("location.pathname")}; };
document.addEventListener("click", (e) => {
  const to = e.target.closest("a");
  if (to) { e.preventDefault(); history.pushState({}, "", to.href); show(); }
});
addEventListener("popstate", show);
</script>`;

describe("within the document", { skip }, () => {
  test("by a link to an anchor", async () => {
    const body = `${link("#far")}<div style="height:3000px"></div><p id="far">far</p>`;
    const run = await recorded({ "index.html": html(body) });
    assert.deepEqual(run.navigations, []);
    assert.notEqual(run.frame(0), run.frame(run.frames - 1));
  });

  test("by a hash router", async () => {
    const body = `${link("#/x")}<main id="m">root</main>
<script>onhashchange = () => { m.textContent = location.hash; ${say("location.hash")}; };</script>`;
    const run = await recorded({ "index.html": html(body) });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["#/x"]);
  });

  test("by a pushState router, and back", async () => {
    const run = await recorded(
      { "index.html": html(ROUTER) },
      [click("#a"), click("#b"), click("#back")].flat(),
    );
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["/x", "/y", "/x"]);
  });
});

describe("what leaves the page in place", { skip }, () => {
  const stays = async (body: string, files: Record<string, string> = {}, more = "") => {
    const script = `${body}<script>go.addEventListener("click", () => {
  setTimeout(() => { ${done("1")}; }, 100);
});</script>`;
    const run = await recorded({
      "index.html": html(script),
      "server.mjs": server(more),
      ...files,
    });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, [1]);
  };

  test("a download", () => stays(link("two.html", "download")));
  for (const [name, text] of [
    ["a.pdf", "%PDF-1.4\n%%EOF\n"],
    ["a.csv", "a,b"],
  ] as const) {
    test(`a link to ${name}`, () => stays(link(name), { [name]: text }));
  }
  test("an answer with no content", () =>
    stays(link("/f"), {}, `if (pathname === "/f") return new Response(null, { status: 204 });`));
  test("a mail link", () => stays(link("mailto:a@b.c")));

  test("a script's pop-up, which is logged", async () => {
    const run = await recorded({
      "index.html": html(button(`window.open("two.html"); ${done("1")};`)),
    });
    assert.deepEqual(run.navigations, []);
    assert.equal(run.events.filter((e) => e.kind === "open").length, 1);
  });
});

describe("what the take refuses", { skip }, () => {
  for (const [name, body, words] of [
    ["a new window", link("two.html", `target="_blank"`), /opened a new window for \/two\.html; /],
    ["the whole window", link("two.html", `target="_top"`), /over the whole window/],
    ["another site", link("https://example.com/away"), /blocked a request to https:/],
    ["an empty 404", link("/nope"), /the page at \/nope answered 404 with an empty body/],
  ] as const) {
    test(name, async () => {
      const files = {
        "index.html": html(body),
        "server.mjs": server(
          `if (pathname === "/nope") return new Response(null, { status: 404 });`,
        ),
      };
      assert.match(await refused(files), words);
    });
  }
});

describe("what the new page was answered with", { skip }, () => {
  test("a 404 with a body is filmed", async () => {
    const run = await recorded({
      "index.html": html(link("/nope")),
      "server.mjs": server(`if (pathname === "/nope") return html("<h1>Not found</h1>", 404);`),
    });
    assert.deepEqual(run.navigations, [["GET", "/nope"]]);
  });

  test("two cookies both reach the page", async () => {
    const run = await recorded({
      "index.html": html(link("/in")),
      "server.mjs": server(`if (pathname === "/in") {
    const two = new Headers({ "content-type": "text/html" });
    two.append("set-cookie", "a=1; Path=/");
    two.append("set-cookie", "b=2; Path=/");
    return new Response("<script>${say("document.cookie").replaceAll('"', '\\"')}</script>", { headers: two });
  }`),
    });
    assert.deepEqual(run.said, ["a=1; b=2"]);
  });
});

describe("the driver's private tracker of a frame", () => {
  const frame = { pendingDocument: () => undefined };
  const page = (frameManager: object) => ({ _connection: { toImpl: () => ({ frameManager }) } });
  const changed =
    /^Error: playwright-core 1\.66\.1 has changed how it tracks a frame's navigation; check Navigation\.watch before moving off 1\.66\.1$/;

  test("is taken when it is all there", () => {
    const whole = { frame: () => frame, frameAbortedNavigation() {} };
    assert.equal(tracker(page(whole), "f"), whole);
  });

  for (const [name, broken] of [
    ["no way to it", {}],
    ["no word for an aborted navigation", page({ frame: () => frame })],
    ["no such frame", page({ frame: () => null, frameAbortedNavigation() {} })],
    ["no pending document", page({ frame: () => ({}), frameAbortedNavigation() {} })],
  ] as const) {
    test(`fails by name with ${name}`, () => {
      assert.throws(() => tracker(broken, "f"), changed);
    });
  }
});
