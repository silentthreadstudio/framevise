/**
 * One case for each way the navigation code works, two takes each: enough to see two takes with the
 * same bytes. The *.matrix.ts files hold every case at eight takes, and `test:matrix` runs them.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { MECHANISMS, type Mechanism } from "./mechanisms.ts";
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
  say,
  server,
  skip,
  visit,
} from "./pages.ts";

const twice = (files: Record<string, string>, steps = visit) =>
  same({ "two.html": BLACK, ...files }, steps);

const form = (method: string) =>
  html(`<form method="${method}" action="two.html"><input id="q" name="a"></form>`);
const sent = [...click("#q"), enter("x"), hold(600)];

const SHORT: Record<Mechanism, () => Promise<void>> = {
  link: async () => {
    const under = `<a id="x">under</a><script>requestAnimationFrame(() =>
  ${say(`!!document.querySelector("a:hover")`)});</script>`;
    const run = await twice({ "index.html": html(link("two.html")), "two.html": html(under) });
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
    assert.deepEqual(run.said, [true]);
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
    m.textContent = await (await fetch("/data")).text();
    await new Promise((next) => setTimeout(next, 100));
    ${done("location.pathname")};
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

  // It shows what the same page shows when it never asks to go: its transition runs on.
  "cancelled form": async () => {
    const page = (wire: string) => ({
      "index.html":
        html(`<style>#v{width:40px;height:40px;background:#a22;transition:width 2s linear}</style>
<div id="v"></div><form action="two.html" method="post"><button id="go">go</button></form>
<script>const run = () => { v.style.width = "300px"; };
${wire}</script>`),
    });
    const steps = [...click("#go"), hold(900)];
    const run = await twice(
      page(`navigation.addEventListener("navigate", (e) => { e.preventDefault(); run(); });`),
      steps,
    );
    const plain = await twice(
      page(`document.querySelector("form").onsubmit = (e) => { e.preventDefault(); run(); };`),
      steps,
    );
    assert.deepEqual(run.navigations, []);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  },

  "patched clock": async () => {
    const counter = (first: string) => ({
      "index.html": html(`<p id="v">0</p><script>${first}
let n = 0; const chance = Math.random(); setInterval(() => v.textContent = ++n + chance, 100);</script>`),
    });
    // Strict, where a write the recorder refused would throw.
    const own = '"use strict"; performance.now = () => 0; window.__recorder = { now: () => 0 };';
    const run = await twice(counter(own), [hold(300)]);
    const plain = await twice(counter(""), [hold(300)]);
    assert.equal(run.hashes.frames, plain.hashes.frames);
    // No timers here: the driver's own clock runs them through the page's MessageChannel.
    const dead = `window.MessageChannel = class { port1 = {}; port2 = { postMessage() {} }; };
navigation.addEventListener("navigate", (e) => { e.preventDefault(); document.title = "kept"; });`;
    const form = `<form action="two.html" method="post"><button id="go">go</button></form>`;
    const kept = app({ "index.html": html(`${form}<script>${dead}</script>`) });
    await record(kept, visit, { limitMs: 30_000 });
  },

  // The answer brings no page, so the old one stays, and the take goes on with it.
  leave: async () => {
    const script = `${link("/f")}<script>go.onclick = () => setTimeout(() => { ${done("'on'")}; }, 100);</script>`;
    const run = await twice({
      "index.html": html(script),
      "server.mjs": server(`if (pathname === "/f") return new Response(null, { status: 204 });`),
    });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["on"]);
  },

  "first page's step back": async () => {
    const body = button(`history.back(); setTimeout(() => { ${done("'on'")}; }, 100)`);
    const run = await twice({ "index.html": html(body) });
    assert.deepEqual(run.said, ["on"]);
  },

  "new window refused": async () => {
    const folder = app({
      "two.html": BLACK,
      "index.html": html(link("two.html", `target="_blank"`)),
    });
    await assert.rejects(record(folder, visit), /opened a new window for \/two\.html; /);
  },

  // Told by a second click: a request sent with the `open` calls has no settled place among
  // their lines in the log.
  "script window": async () => {
    const open = (name: string) => `window.open("two.html", "${name}") === null`;
    const nested = "<iframe srcdoc='<iframe name=deep></iframe>'></iframe>";
    const body = `<iframe name="print" hidden></iframe><div hidden>${nested}</div>
<button id="go">go</button><script>
let got;
go.onclick = () => {
  if (window.told) { window.open("two.html", "_self"); return; }
  if (got) { window.told = true; ${say("got")}; return; }
  got = [${open("")}, ${open("status")}, ${open("print")}, ${open("deep")}];
};
</script>`;
    const run = await twice({ "index.html": html(body) }, [
      ...click("#go"),
      ...click("#go"),
      ...click("#go"),
    ]);
    assert.deepEqual(run.said, [[true, true, false, false]]);
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
    assert.equal(run.events.filter((e) => e.kind === "open").length, 2);
    // One handler's lines stand in the order it made them, though a request is announced and an
    // `open` is read from the page.
    const both = `window.open("two.html"); ${say("1")}; window.open("two.html")`;
    const one = await twice({ "index.html": html(button(both)) });
    const kinds = one.events.map((e) => e.kind).filter((k) => k === "open" || k === "request");
    assert.deepEqual(kinds, ["open", "request", "open"]);
  },

  // Each write takes long enough in real time that only a take that waits for it goes on in time.
  // The first is part of opening the database, the second a transaction of the page's own.
  "database wait": async () => {
    const write = `const put = (store, at) => {
        for (let i = 0; i < 40; i++) store.put(new Uint8Array(1 << 20), at + i);
      };
      const asked = indexedDB.open("d", Date.now());
      asked.onupgradeneeded = () => put(asked.result.objectStoreNames.length
        ? asked.transaction.objectStore("s") : asked.result.createObjectStore("s"), 0);
      asked.onsuccess = () => {
        const made = asked.result.transaction("s", "readwrite");
        put(made.objectStore("s"), 40);
        made.oncomplete = () => { asked.result.close(); location.href = "/"; };
      };`;
    const run = await twice(
      { "index.html": html(link("two.html")), "two.html": html(button(write), "#000") },
      [...click("#go"), ...click("#go"), hold(600)],
    );
    assert.equal(run.navigations.length, 2);
    assertSameLag(run.events);
  },

  "document with no request": async () => {
    const run = await twice({ "index.html": html(button(`location.href = "about:blank"`)) });
    assert.deepEqual(run.navigations, [["GET", "about:blank"]]);
  },

  "answer status": async () => {
    const files = {
      "index.html": html(link("/nope")),
      "server.mjs": server(`if (pathname === "/nope") return html("<h1>Not found</h1>", 404);
  if (pathname === "/bare") return new Response(null, { status: 404 });`),
    };
    const run = await twice(files);
    assert.equal(run.events.find((e) => e.kind === "navigate")?.status, 404);
    const bare = app({ ...files, "index.html": html(link("/bare")) });
    await assert.rejects(record(bare, visit), /at \/bare answered 404 with an empty body/);
  },

  // A document that boots a router stays "loading".
  "page still loading": async () => {
    const routes = `<script>navigation.addEventListener("navigate", (e) => {
  if (e.canIntercept) e.intercept({ async handler() {
    await new Promise((next) => setTimeout(next, 100)); ${done("'routed'")};
  } });
});
navigation.navigate("?home");</script>`;
    const routed = await twice({ "index.html": html(link("two.html")), "two.html": html(routes) });
    assert.deepEqual(routed.said, ["routed"]);
  },

  "step limit named": async () => {
    const folder = app({
      "index.html": html(link("/never")),
      "server.mjs": server(`if (pathname === "/never") await new Promise(() => {});`),
    });
    // The load before the click has the same limit: room for a slow start.
    await assert.rejects(
      record(folder, visit, { limitMs: 20_000 }),
      /ran past its limit of 20000 ms: waiting \d+ s for the browser to finish a navigation/,
    );
  },

  "whole window refused": async () => {
    const folder = app({
      "two.html": BLACK,
      "index.html": html(link("two.html", `target="_top"`)),
    });
    await assert.rejects(record(folder, visit), /load \/two\.html over the whole window/);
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

test("every mechanism has its case, and every group of the matrix names its own", () => {
  const named = new Set<string>();
  const holds = (mechanism: string, text: string, where: string) => {
    const pattern = MECHANISMS[mechanism as Mechanism];
    assert.ok(pattern, `${where} names "${mechanism}", which is no mechanism`);
    assert.ok(pattern.test(text), `${where} has nothing to do with "${mechanism}"`);
  };
  for (const file of readdirSync(import.meta.dirname).filter((f) => f.endsWith(".matrix.ts"))) {
    const text = readFileSync(join(import.meta.dirname, file), "utf8");
    // A group, with what stands before it in the file since the group above.
    for (const part of text.split(/^\}\);\n/m)) {
      if (!/^describe\(/m.test(part)) continue;
      const found = /^describe\(\s*covers\(\s*\[([^\]]*)\],/m.exec(part);
      assert.ok(found, `a group in ${file} names no mechanism`);
      const mechanisms = [...(found[1] as string).matchAll(/"([^"]+)"/g)].map(
        (m) => m[1] as string,
      );
      assert.ok(mechanisms.length > 0, `a group in ${file} names no mechanism`);
      for (const mechanism of mechanisms) {
        holds(mechanism, part.slice(found.index + found[0].length), `a group in ${file}`);
        named.add(mechanism);
      }
    }
  }
  for (const [mechanism, run] of Object.entries(SHORT)) holds(mechanism, String(run), "a case");
  const all = Object.keys(MECHANISMS).sort();
  assert.deepEqual(Object.keys(SHORT).sort(), all);
  assert.deepEqual([...named].sort(), all);
});
