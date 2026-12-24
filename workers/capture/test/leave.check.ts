/** What must hold across a change of page: old requests, cookies, and the page a step measures. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BrowserContext } from "playwright-core";
import type { Gate } from "../src/gate.ts";
import { ORIGIN, type PageEnd, serve } from "../src/site.ts";
import { app, click, html, link, record, same, say, server, skip } from "./pages.ts";

const SYNC = (url: string) =>
  `{ const x = new XMLHttpRequest(); x.open("GET", "${url}", false); x.send(); }`;
const COOKIES = `setTimeout(() => { ${say("document.cookie")}; }, 200);`;
/** `/slow?<name>` is answered, with a cookie of that name, once `/release?<name>` has been asked. */
const LATE = `const gates = new Map();
const gate = (name) => {
  if (!gates.has(name)) gates.set(name, Promise.withResolvers());
  return gates.get(name);
};
export async function fetch(request) {
  const { pathname, search } = new URL(request.url);
  if (pathname === "/release") gate(search).resolve();
  if (pathname !== "/slow") return new Response("ok");
  await gate(search).promise;
  return new Response("", { headers: { "set-cookie": search.slice(1) + "=1; path=/" } });
}`;

describe("across a change of page", { skip, concurrency: 3 }, () => {
  test("what the old page was still waiting for ends as aborted and is never given", async () => {
    // A `keepalive` request outlives its page: the browser reports it cancelled when the page goes,
    // and would still take the cookie of an answer it was given after that.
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

  // The server answers when the new document's script asks it to: after the browser has cancelled
  // the old page's request, and before that document has loaded, so the take has not let go of it.
  test("an answer that comes while the new page loads is not given either", async () => {
    const files = {
      "index.html": html(`<button id="go">go</button><script>
go.onclick = () => {
  fetch("/slow", { keepalive: true });
  location.href = "two.html";
};</script>`),
      "two.html": html(`<script>
const x = new XMLHttpRequest();
x.open("GET", "/release", false);
x.send();
setTimeout(() => { ${say("document.cookie")}; }, 200);
</script>`),
      "server.mjs": `let release;
const released = new Promise((done) => (release = done));
export async function fetch(request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/release") release();
  if (pathname !== "/slow") return new Response("ok");
  await released;
  return new Response("", { headers: { "set-cookie": "late=1; path=/" } });
}`,
    };
    const run = await record(app(files), [...click("#go"), { do: "hold", ms: 500 }]);
    const slow = run.events.find((e) => e.url === "/slow");
    assert.equal(run.events.find((e) => e.request === slow?.id)?.outcome, "aborted");
    assert.deepEqual(run.said, [""]);
  });

  test("a reload and a step back give nothing of what the old page asked for", async () => {
    const files = {
      "index.html": html(`<button id="go">go</button><script>
go.onclick = () => {
  sessionStorage.step = 1;
  fetch("/slow?reload", { keepalive: true });
  location.reload();
};
if (sessionStorage.step === "1") {
  ${SYNC("/release?reload")}
  setTimeout(() => { location.href = "two.html"; }, 100);
}
if (sessionStorage.step === "2") {
  ${SYNC("/release?back")}
  ${COOKIES}
}
</script>`),
      "two.html": html(`<script>
sessionStorage.step = 2;
fetch("/slow?back", { keepalive: true });
history.back();
</script>`),
      "server.mjs": LATE,
    };
    const run = await record(app(files), [...click("#go"), { do: "hold", ms: 800 }]);
    assert.deepEqual(run.said, [""]);
  });

  // Each in a take of its own: in one, the removed frame's order does not come about.
  for (const [name, then, onTold] of [
    ["leaves", `location.href = "g.html";`, ""],
    ["is removed", `parent.postMessage("asked", "*");`, "f.remove();"],
  ] as const) {
    test(`a frame that ${name} is given nothing of what it asked for`, async () => {
      const files = {
        "index.html": html(`<iframe id="f" src="f.html"></iframe><script>
onmessage = () => {
  ${onTold}
  ${SYNC("/release?frame")}
  ${COOKIES}
};
setTimeout(() => f.contentWindow.postMessage(1, "*"), 700);
</script>`),
        "f.html": html(`<script>onmessage = () => {
  fetch("/slow?frame", { keepalive: true });
  ${then}
};</script>`),
        "g.html": html(`<script>parent.postMessage("gone", "*");</script>`),
        "server.mjs": LATE,
      };
      const run = await record(app(files), [{ do: "hold", ms: 1200 }]);
      assert.deepEqual(run.said, [""]);
    });
  }

  // No keepalive: the browser follows none of its redirects here. The page sees a hop's answer by
  // its cookie, and that the server has the next hop by an image.
  test("a redirect chain of which a hop was given reads as answered when cancelled", async () => {
    const files = {
      "index.html": html(`<button id="go">go</button><script>
const whenAsked = (cookie, hop, then) => {
  let tries = 0;
  const look = () => {
    const image = new Image();
    image.onload = then;
    image.onerror = look;
    image.src = "/asked?" + hop + "&" + tries++;
  };
  const seen = () => {
    if (!document.cookie.includes(cookie)) return;
    cookieStore.removeEventListener("change", seen);
    look();
  };
  cookieStore.addEventListener("change", seen);
};
go.onclick = () => {
  const stop = new AbortController();
  whenAsked("a=1", "a", () => {
    stop.abort();
    // A turn of the network, for the browser to cancel before the server is asked anything more.
    const turn = new Image();
    turn.onload = turn.onerror = () => {
      whenAsked("c=1", "b", () => { location.href = "two.html"; });
      fetch("/b1");
    };
    turn.src = "/turn";
  });
  fetch("/a1", { signal: stop.signal }).catch(() => {});
};
</script>`),
      "two.html": html(`<script>${SYNC("/release")} ${COOKIES}</script>`),
      "server.mjs": `const asked = new Set();
const { promise, resolve } = Promise.withResolvers();
const to = (status, location, name) =>
  new Response(null, { status, headers: { location, "set-cookie": name + "=1; path=/" } });
export async function fetch(request) {
  const { pathname, search } = new URL(request.url);
  if (pathname === "/a1") return to(302, "/slow?a", "a");
  if (pathname === "/b1") return to(302, "/b2", "b");
  if (pathname === "/b2") return to(307, "/slow?b", "c");
  if (pathname === "/release") resolve();
  if (pathname === "/asked") {
    if (!asked.has(search.slice(1, 2))) return new Response("", { status: 404 });
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>";
    return new Response(svg, { headers: { "content-type": "image/svg+xml" } });
  }
  if (pathname !== "/slow") return new Response("ok");
  asked.add(search.slice(1));
  await promise;
  return new Response("", { headers: { "set-cookie": "late=1; path=/" } });
}`,
    };
    const run = await record(app(files), [...click("#go"), { do: "hold", ms: 800 }]);
    const ends = ["/a1", "/b1"].map((url) => {
      const request = run.events.find((e) => e.url === url);
      const end = run.events.find((e) => e.request === request?.id);
      return [end?.outcome, end?.status];
    });
    assert.deepEqual(run.said, ["a=1; b=1; c=1"]);
    assert.deepEqual(ends, [
      ["answered", 302],
      ["answered", 307],
    ]);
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

/** The browser played by hand, for orders no page reaches: it only records what it is given. */
async function byHand() {
  const folder = app({ "server.mjs": `export const fetch = () => new Response("");` });
  const events = new Map<string, (request: unknown) => void>();
  let route: (route: unknown) => Promise<void> = async () => {};
  const context = {
    on: (name: string, listener: (request: unknown) => void) => events.set(name, listener),
    route: async (_: string, handler: typeof route) => {
      route = handler;
    },
    routeWebSocket: async () => {},
  } as unknown as BrowserContext;
  const gate = { answerWith() {}, note() {}, blocked: () => undefined } as unknown as Gate;
  const ends: PageEnd[] = [];
  const site = await serve(context, folder, "main.js", gate, {
    onCall: () => "request-1",
    onEnd: (_, end) => ends.push(end),
    onSave() {},
  });
  const request = (status: number, from: object | null = null) => ({
    url: () => `${ORIGIN}/slow`,
    method: () => "GET",
    resourceType: () => "fetch",
    headers: () => ({}),
    allHeaders: async () => ({}),
    redirectedFrom: () => from,
    isNavigationRequest: () => false,
    postDataBuffer: () => null,
    existingResponse: () => ({ status: () => status, headers: () => ({}) }),
  });
  const emit = (name: string, of: object) => events.get(name)?.(of);
  return { site, ends, request, emit, route: (of: unknown) => route(of) };
}

test("an answer given while the page is being replaced is logged as answered", async () => {
  const { site, ends, request, emit, route } = await byHand();
  const given: string[] = [];
  try {
    const slow = request(200);
    emit("request", slow);
    const routed = route({
      request: () => slow,
      fulfill: async () => given.push("fulfilled"),
      abort: async () => given.push("aborted"),
    });
    const until = Date.now() + 10_000;
    while (site.held().length === 0 && Date.now() < until) {
      await new Promise((done) => setImmediate(done));
    }
    // The page starts to go, the answer is given, and only then is the new document in place.
    const left = site.leaving();
    site.held()[0]?.release();
    await routed;
    left();
    emit("requestfinished", slow);
    assert.deepEqual(given, ["fulfilled"]);
    assert.deepEqual(ends, [{ outcome: "answered", status: 200 }]);
  } finally {
    await site.close();
  }
});

test("a chain of which a hop was given is answered, however late the browser cancels", async () => {
  const { site, ends, request, emit } = await byHand();
  try {
    const first = request(302);
    emit("request", first);
    emit("request", request(200, first));
    // The new document is in place before the browser has said anything of the old hop.
    site.leaving()();
    assert.deepEqual(ends, [{ outcome: "answered", status: 302 }]);
  } finally {
    await site.close();
  }
});
