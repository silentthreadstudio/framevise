/** A take goes on into another document, however the page asks for it. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { covers } from "./mechanisms.ts";
import {
  button,
  click,
  done,
  enter,
  hold,
  html,
  type Logged,
  link,
  recorded,
  server,
  skip,
} from "./pages.ts";

/** Every take is refused, and in the same words. */
/** The log's requests and navigations, in its own order. */
const listed = (events: Logged[]) =>
  events.filter((e) => e.kind === "request" || e.kind === "navigate").map((e) => e.url);

describe(covers(["link", "form post", "form get", "later navigation"], "to another document"), {
  skip,
}, () => {
  for (const [name, body, url] of [
    ["a link", link("two.html"), "/two.html"],
    ["location.href", button(`location.href = "two.html"`), "/two.html"],
    ["location.assign()", button(`location.assign("two.html")`), "/two.html"],
    ["location.replace()", button(`location.replace("two.html")`), "/two.html"],
    ["a redirect", link("/moved"), "/moved"],
    [
      "a timer after the click",
      button(`setTimeout(() => (location = "two.html"), 300)`),
      "/two.html",
    ],
    ["navigation.navigate()", button(`navigation.navigate("two.html")`), "/two.html"],
  ] as const) {
    test(`by ${name}`, async () => {
      const run = await recorded({
        "index.html": html(body),
        "server.mjs": server(`if (pathname === "/moved")
    return new Response(null, { status: 302, headers: { location: "/two.html" } });`),
      });
      assert.deepEqual(run.navigations, [["GET", url]]);
    });
  }

  for (const call of ["location.reload()", "navigation.reload()"]) {
    test(`by ${call}`, async () => {
      const body = button(`sessionStorage.again = 1; ${call};`);
      const run = await recorded({
        "index.html": html(`${body}<script>if (sessionStorage.again) { ${done("1")}; }</script>`),
      });
      assert.deepEqual(run.navigations, [["GET", "/"]]);
    });
  }

  for (const method of ["get", "post"]) {
    test(`by a ${method} form sent with Enter`, async () => {
      const run = await recorded(
        {
          "index.html": html(
            `<form action="/sent" method="${method}"><input id="q" name="q"></form>`,
          ),
          "server.mjs": server(`if (pathname === "/sent") {
    const q = request.method === "POST"
      ? (await request.formData()).get("q")
      : new URL(request.url).searchParams.get("q");
    return html("<h1>" + q + "</h1>");
  }`),
        },
        [...click("#q"), enter("cats"), hold(300)],
      );
      const url = method === "get" ? "/sent?q=cats" : "/sent";
      assert.deepEqual(run.navigations, [[method.toUpperCase(), url]]);
    });
  }

  test("by a login by fetch then location.assign, each request on its side of the line", async () => {
    const run = await recorded({
      "index.html": html(
        button(`await fetch("/auth", { method: "POST" }); location.assign("/dash");`),
      ),
      "server.mjs": server(`if (pathname === "/dash")
    return html("<h1 id=h></h1><script>fetch('/me').then((r) => r.text()).then((t) => h.textContent = t)</script>");`),
    });
    assert.deepEqual(listed(run.events), ["/auth", "/dash", "/me"]);
  });

  test("by history and navigation, back and forward", async () => {
    const one = html(
      button(`const turn = +(sessionStorage.turn || 0); sessionStorage.turn = turn + 1;
if (turn === 0) location.href = "two.html";
else if (turn === 1) history.forward();
else navigation.forward();`),
    );
    const two = html(
      `<button id="b">b</button><script>
b.onclick = () => (+sessionStorage.turn === 1 ? history.back() : navigation.back());
</script>`,
      "#000",
    );
    const run = await recorded(
      { "index.html": one, "two.html": two },
      [click("#go"), click("#b"), click("#go"), click("#b"), click("#go")].flat(),
    );
    assert.deepEqual(
      run.navigations.map(([, url]) => url),
      ["/two.html", "/", "/two.html", "/", "/two.html"],
    );
  });

  test("by a module that awaits a fetch before it draws, its answer timed", async () => {
    const run = await recorded(
      {
        "index.html": html(link("two.html")),
        "two.html": html(
          `<script type="module">await fetch("/late"); ${done("1")};</script>`,
          "#000",
        ),
      },
      [...click("#go"), hold(600)],
      { answerMs: { "/late": 300 } },
    );
    const [went] = run.events.filter((e) => e.kind === "navigate") as [Logged];
    const [end] = run.events.filter((e) => e.kind === "end") as [Logged];
    assert.equal(end.frame, went.frame + 9);
    assert.deepEqual(run.said, [1]);
  });
});
