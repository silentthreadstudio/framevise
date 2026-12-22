/**
 * The ways an ordinary site moves, each recorded eight times over: the takes must be one. A wait is
 * for another document only; what a page does within its own runs on the film's clock.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Tape, TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { tracker } from "../src/navigation.ts";
import { app, click, html, type Logged, record, same, say, server, skip } from "./pages.ts";

const TAKES = 8;
const hold = (ms: number): TapeStep => ({ do: "hold", ms });
const enter = (text: string): TapeStep => ({ do: "type", text: `${text}\n` });
const after = [...click("#go"), hold(600)];
const BLACK = html("two", "#000");
const link = (href: string, more = "") => `<a id="go" href="${href}" ${more}>go</a>`;
const button = (on: string, more = "") =>
  `<button id="go">go</button>${more}<script>go.onclick = async () => { ${on} };</script>`;
/** Says `what` and repaints: a frame shows that the page went on. */
const done = (what: string) => `document.body.style.background = "#247"; ${say(what)}`;
const DATA = `if (pathname === "/data") return new Response("data");`;

const recorded = (
  files: Record<string, string>,
  steps: TapeStep[] = after,
  more: Partial<Tape> = {},
) => same({ "two.html": BLACK, "server.mjs": server(""), ...files }, steps, more, TAKES);

/** Every take is refused, and in the same words. */
const refused = async (files: Record<string, string>) => {
  const folder = app({ "two.html": BLACK, ...files });
  const said: string[] = [];
  while (said.length < TAKES) {
    const two = [record(folder, after), record(folder, after)].map((take) =>
      take.then(
        () => assert.fail("the take was recorded"),
        (error: Error) => error.message,
      ),
    );
    said.push(...(await Promise.all(two)));
  }
  assert.equal(new Set(said).size, 1, said.join("\n"));
  return said[0] as string;
};

/** The log's requests and navigations, in its own order. */
const listed = (events: Logged[]) =>
  events.filter((e) => e.kind === "request" || e.kind === "navigate").map((e) => e.url);

describe("to another document", { skip, concurrency: 2 }, () => {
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

describe("within the document", { skip, concurrency: 2 }, () => {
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

describe("a router on the Navigation API", { skip, concurrency: 2 }, () => {
  for (const [name, work] of WAITS) {
    test(`whose handler waits for ${name}`, async () => {
      const { api, plain } = routed(work);
      const files = (page: string) => ({ "index.html": html(page), "server.mjs": server(DATA) });
      const run = await recorded(files(api));
      const control = await same(files(plain), after);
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
    for (let takes = 0; takes < TAKES; takes += 2) {
      const two = await Promise.all([record(folder, after), record(folder, after)]);
      for (const run of two) assert.deepEqual(run.said, ["/x"]);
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

/**
 * A post the page cancels, in a `navigate` handler or with `window.stop()`, shows what the same page
 * shows when it never asks to go.
 */
describe("a form post the page does not let go", { skip, concurrency: 2 }, () => {
  const long = hold(900);
  const styles = `<style>@keyframes s{to{transform:rotate(360deg)}}
#sp{width:80px;height:80px;background:linear-gradient(#a22,#247);animation:s .7s linear infinite}
#tr{width:40px;height:40px;background:#fa0;transition:width 2s linear}
input{caret-color:red}</style><div id="sp"></div><div id="tr"></div>`;
  const move = `document.getElementById("tr").style.width = "300px"`;
  const form = (inside: string) => `<form action="two.html" method="post">${inside}</form>`;

  const asIfNot = async (page: string, control: string, steps: TapeStep[], rest = styles) => {
    const run = await recorded({ "index.html": html(page + rest) }, steps);
    const plain = await same({ "index.html": html(control + rest) }, steps);
    assert.deepEqual(run.navigations, []);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  };

  /** A page whose `run` follows a post cancelled by its navigate handler, or by its `onsubmit`. */
  const cancelled = (body: string, run: string) => {
    const page = (wire: string) =>
      `${form(`<button id="go">go</button>`)}${body}<script>const run = () => { ${run} };
${wire}</script>`;
    return [
      page(`navigation.addEventListener("navigate", (e) => { e.preventDefault(); run(); })`),
      page(`document.querySelector("form").onsubmit = (e) => { e.preventDefault(); run(); }`),
    ] as const;
  };

  test("with a spinner, a transition and a focused field", async () => {
    const page = (handler: string) =>
      `${form(`<input id="a" name="a">`)}<script>${handler}</script>`;
    await asIfNot(
      page(`navigation.addEventListener("navigate", (e) => { e.preventDefault(); ${move}; })`),
      page(`onsubmit = (e) => { e.preventDefault(); ${move}; }`),
      [...click("#a"), enter("ab"), long],
    );
  });

  test("by window.stop()", async () => {
    const page = (on: string) => form("") + button(`${on}; ${move}`);
    await asIfNot(page(`document.querySelector("form").submit(); window.stop()`), page(""), [
      ...click("#go"),
      long,
    ]);
  });

  test("from a timer", async () => {
    const page = (on: string) => form("") + button(`setTimeout(() => { ${on}; ${move}; }, 100)`);
    await asIfNot(
      `${page(`document.querySelector("form").requestSubmit()`)}
<script>navigation.addEventListener("navigate", (e) => e.preventDefault());</script>`,
      page(""),
      [...click("#go"), long],
    );
  });

  for (const [name, css, body, run] of [
    [
      "a scroll timeline keeps its place",
      `@keyframes g{from{width:0}to{width:400px}}
#bar{position:fixed;top:0;left:0;height:30px;width:100px;background:#a22;animation:g linear;animation-timeline:scroll(root)}`,
      `<div id="bar"></div><div style="height:1800px"></div>`,
      `scrollTo(0, 500)`,
    ],
    [
      "a view timeline keeps its place",
      `@keyframes f{from{opacity:.1;transform:translateX(200px)}to{opacity:1;transform:none}}
.card{height:200px;background:#247;margin:10px;animation:f linear both;animation-timeline:view();animation-range:entry 0% cover 60%}`,
      `<div style="height:100px"></div><div class="card"></div><div class="card"></div>
<div class="card"></div><div style="height:900px"></div>`,
      `scrollTo(0, 200)`,
    ],
    [
      "the last child's style stays",
      `html > body:last-child{background:#fd8} body > :last-child{outline:12px solid #a22}`,
      `<div></div>`,
      "",
    ],
  ] as const) {
    test(name, async () => {
      const [page, control] = cancelled(body, run);
      await asIfNot(page, control, [...click("#go"), long], `<style>${css}</style>`);
    });
  }

  test("under a style policy the caret is hidden, and no violation reaches the page", async () => {
    const policy = "default-src 'self'; script-src 'nonce-n'; style-src 'nonce-n'";
    const files = (wire: string) => {
      const page = `<!doctype html><meta charset=utf-8><style nonce=n>body{margin:0}
input,button{display:block;width:200px;height:60px;font-size:40px}</style><input id=a value=hello>
<form action=two.html method=post><button id=go>go</button></form><script nonce=n>
addEventListener("securitypolicyviolation", (e) => { ${say("e.violatedDirective")}; });
const run = () => a.focus(); ${wire}</script>`;
      return {
        "index.html": html(`<script>location.replace("/p")</script>`),
        "server.mjs": server(`if (pathname === "/p") return html(${JSON.stringify(page)}, 200,
    { "content-security-policy": ${JSON.stringify(policy)} });`),
      };
    };
    const steps = [...click("#go"), long];
    const run = await recorded(
      files(`navigation.addEventListener("navigate", (e) => {
  if (e.formData) { e.preventDefault(); run(); }
})`),
      steps,
    );
    const plain = await same(
      files(`document.querySelector("form").onsubmit = (e) => { e.preventDefault(); run(); }`),
      steps,
    );
    assert.deepEqual(run.said, []);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  });
});

describe("what leaves the page in place", { skip, concurrency: 2 }, () => {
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

describe("what the take refuses", { skip, concurrency: 2 }, () => {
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

describe("what the new page was answered with", { skip, concurrency: 2 }, () => {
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
