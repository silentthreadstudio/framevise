/**
 * Every other way a page can leave, stay or half leave: the browser's word decides each, never a
 * guess, so none may run into the step's limit and each must be one take.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { app, click, html, type Logged, record, same, say, skip } from "./pages.ts";

/** A button that runs `on`, and whatever else the page holds. */
const button = (on: string, more = "") =>
  `<button id="go">go</button>${more}<script>go.onclick = async () => { ${on} };</script>`;
const link = (href: string, more = "") => `<a id="go" href="${href}" ${more}>go</a>`;
const BLACK = html("two", "#000");
const after = [...click("#go"), { do: "hold", ms: 300 } as TapeStep];
/** Paints the page a while later: a take that goes on after what stayed shows it. */
const later = `setTimeout(() => { document.body.style.background = "#247"; ${say("'on'")}; }, 100)`;
/** A take of this many, where one in two once went wrong. */
const MANY = 8;

/** Answers as `routes` say, after a wait no two takes share. */
const server = (routes: string) => `const html = (body, status = 200, more = {}) =>
  new Response(body, { status, headers: { "content-type": "text/html", ...more } });
export async function fetch(request) {
  await new Promise((done) => setTimeout(done, Math.random() * 300));
  const { pathname } = new URL(request.url);
  ${routes}
  return new Response("ok");
}`;

const recorded = async (files: Record<string, string>, steps = after, count = 2) =>
  same({ "two.html": BLACK, "server.mjs": server(""), ...files }, steps, {}, count);

const why = async (files: Record<string, string>, more = {}) =>
  record(app({ "two.html": BLACK, ...files }), after, more).then(
    () => assert.fail("the take was recorded"),
    (error: Error) => error.message,
  );

describe("back and forward through the Navigation API", { skip, concurrency: 2 }, () => {
  for (const [name, call] of [
    ["back()", "navigation.back()"],
    [
      "traverseTo()",
      "navigation.traverseTo(navigation.entries()[navigation.currentEntry.index - 1].key)",
    ],
  ] as const) {
    test(`navigation.${name} goes back`, async () => {
      const two = html(`<button id="b" onclick="${call}">b</button>`, "#000");
      const run = await recorded(
        { "index.html": html(link("two.html")), "two.html": two },
        [...click("#go"), ...click("#b"), { do: "hold", ms: 300 }],
        MANY,
      );
      assert.deepEqual(run.navigations, [
        ["GET", "/two.html"],
        ["GET", "/"],
      ]);
    });
  }

  test("navigation.forward() goes forward", async () => {
    const one = html(
      button(`sessionStorage.s ? navigation.forward() : (location.href = "two.html")`),
    );
    const two = html(`<button id="b" onclick="sessionStorage.s = 1; history.back()">b</button>`);
    const run = await recorded(
      { "index.html": one, "two.html": two },
      [...click("#go"), ...click("#b"), ...click("#go")],
      MANY,
    );
    assert.equal(run.navigations.length, 3);
  });

  for (const call of ['navigation.navigate("two.html")', "navigation.reload()"]) {
    test(`${call} loads it`, async () => {
      const run = await recorded({ "index.html": html(button(call)) }, after, MANY);
      assert.equal(run.navigations.length, 1);
    });
  }

  test("a step back that moves only a frame inside the page is no navigation", async () => {
    const script = button(
      `history.pushState(1, "", "?p");
       f.contentWindow.location.href = "f2.html";
       await new Promise((done) => (f.onload = done));
       history.back();
       ${later};`,
      `<iframe id="f" src="f1.html"></iframe>`,
    );
    const run = await recorded({ "index.html": html(script), "f1.html": "1", "f2.html": "2" });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["on"]);
  });

  for (const [name, handler] of [
    ["stops", `e.navigationType === "traverse" && e.preventDefault()`],
    ["does itself", "e.canIntercept && e.intercept()"],
  ] as const) {
    test(`a step back the page ${name} is no navigation`, async () => {
      const script = `${button(`history.pushState(1, "", "?p"); history.back(); ${later};`)}
        <script>navigation.addEventListener("navigate", (e) => { ${handler}; });</script>`;
      const run = await recorded({ "index.html": html(script) });
      assert.deepEqual(run.navigations, []);
      assert.deepEqual(run.said, ["on"]);
    });
  }

  test("a step back on the page's first page does nothing", async () => {
    const run = await recorded({ "index.html": html(button(`history.back(); ${later};`)) });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, ["on"]);
  });

  test("the browser keeps no page in its back/forward cache", async () => {
    const one = html(`${link("two.html")}<script>
onpageshow = (e) => ${say("e.persisted")};
</script>`);
    const two = html(`<button id="b" onclick="history.back()">b</button>`);
    const run = await recorded({ "index.html": one, "two.html": two }, [
      ...click("#go"),
      ...click("#b"),
    ]);
    // A page restored from the cache runs no script again and loads nothing: none of this would hold.
    assert.deepEqual(run.said, [false]);
  });
});

describe("a link to what the browser does not show", { skip, concurrency: 3 }, () => {
  const files = { "doc.pdf": "%PDF-1.4\n%%EOF\n", "a.zip": "PK", "a.csv": "a,b" };
  for (const name of Object.keys(files)) {
    test(`to ${name} in app/ leaves the page in place`, async () => {
      const script = `${link(name)}<script>go.addEventListener("click", () => { ${later} });</script>`;
      const run = await recorded({ "index.html": html(script), ...files });
      assert.deepEqual(run.navigations, []);
      assert.deepEqual(run.said, ["on"]);
    });
  }

  for (const [name, answer] of [
    ["a PDF", `new Response("%PDF-1.4", { headers: { "content-type": "application/pdf" } })`],
    ["a CSV", `new Response("a,b", { headers: { "content-type": "text/csv" } })`],
    [
      "unnamed bytes",
      `new Response("x", { headers: { "content-type": "application/octet-stream" } })`,
    ],
    [
      "an attachment",
      `new Response("x", { headers: { "content-disposition": "attachment; filename=a.html", "content-type": "text/html" } })`,
    ],
    ["no content", "new Response(null, { status: 204 })"],
  ] as const) {
    test(`that the server answers with ${name} leaves the page in place`, async () => {
      const run = await recorded({
        "index.html": html(link("/f")),
        "server.mjs": server(`if (pathname === "/f") return ${answer};`),
      });
      assert.deepEqual(run.navigations, []);
    });
  }

  test("to a text file shows it, as the browser does", async () => {
    const run = await recorded({ "index.html": html(link("notes.txt")), "notes.txt": "hello" });
    assert.deepEqual(run.navigations, [["GET", "/notes.txt"]]);
  });

  test("by a download attribute leaves the page in place", async () => {
    const run = await recorded({ "index.html": html(link("two.html", "download")) });
    assert.deepEqual(run.navigations, []);
  });
});

describe("a navigation that is stopped or half made", { skip, concurrency: 3 }, () => {
  const form = `<form id="f" method="post" action="two.html"></form>`;
  const cancel = `<script>navigation.addEventListener("navigate", (e) => e.preventDefault());</script>`;
  const cases: [string, string][] = [
    ["a link its handler cancels", link("two.html") + cancel],
    ["a posted form its handler cancels", button("f.requestSubmit()", form) + cancel],
    ["a submitted form its handler cancels", button("f.submit()", form) + cancel],
    ["a script's address its handler cancels", button(`location.href = "two.html"`) + cancel],
    [
      "a form the page does itself",
      `${button("f.requestSubmit()", form)}
       <script>navigation.addEventListener("navigate", (e) => e.intercept());</script>`,
    ],
    ["a script's address stopped at once", button(`location.href = "two.html"; window.stop();`)],
    ["a form stopped at once", button("f.submit(); window.stop();", form)],
    ["a mail address", button(`location.href = "mailto:a@b.c"`)],
    ["a script address", button(`location.href = "javascript:void(0)"`)],
    [
      "a dialog's form",
      `<dialog open><form method="dialog"><button id="go">x</button></form></dialog>`,
    ],
  ];
  for (const [name, body] of cases) {
    test(`by ${name} leaves the take going`, async () => {
      const script = `${body}<script>go.addEventListener("click", () => { ${later} });</script>`;
      const run = await recorded({ "index.html": html(script) });
      assert.deepEqual(run.navigations, []);
      assert.deepEqual(run.said, ["on"]);
    });
  }

  test("after a form stopped at once, the next one is followed", async () => {
    const script = button(
      `if (sessionStorage.s) return f.submit();
       sessionStorage.s = 1; f.submit(); window.stop();
       setTimeout(() => (location.href = "two.html"), 100);`,
      form,
    );
    const run = await recorded({ "index.html": html(script) }, [
      ...click("#go"),
      { do: "hold", ms: 500 },
    ]);
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  });
});

describe("a new window", { skip, concurrency: 3 }, () => {
  test("asked for by a script is not opened, is logged, and the take goes on", async () => {
    const script = button(
      `const a = window.open("two.html");
       const b = window.open("https://example.com/share", "pop", "width=1");
       window.open("mailto:a@b.c"); window.open();
       ${say("[a, b]")};
       ${later};`,
    );
    const run = await recorded({ "index.html": html(script) });
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(run.said, [[null, null], "on"]);
    const opened = run.events.filter((e) => e.kind === "open").map((e) => e.url);
    assert.deepEqual(opened, ["/two.html", "https://example.com/share"]);
  });

  // Each is also a property of the window, which `in window.frames` took for a frame of the page.
  test("that a script names like a property of the window is not opened either", async () => {
    const names = ["print", "status", "history", "find", "name"];
    const script = button(
      `const given = ${JSON.stringify(names)}.map((n) => window.open("two.html", n));
       ${say("given")};`,
    );
    const run = await recorded({ "index.html": html(script) });
    assert.deepEqual(run.said, [names.map(() => null)]);
    const opened = run.events.filter((e) => e.kind === "open").map((e) => e.url);
    assert.deepEqual(
      opened,
      names.map(() => "/two.html"),
    );
  });

  test("that a script names after a frame of the page goes to that frame", async () => {
    const frames = `<iframe name="print" hidden></iframe><iframe src="in.html" hidden></iframe>`;
    const script = button(
      `${say(`["print", "deep"].map((n) => window.open("two.html", n) !== null)`)};`,
      frames,
    );
    const run = await recorded({
      "index.html": html(script),
      "in.html": `<iframe name="deep"></iframe>`,
    });
    assert.deepEqual(run.said, [[true, true]]);
    assert.deepEqual(run.navigations, []);
    assert.deepEqual(
      run.events.filter((e) => e.kind === "open"),
      [],
    );
  });

  test("that a script names _self is the page's own navigation", async () => {
    const run = await recorded({
      "index.html": html(button(`window.open("two.html", "_self")`)),
    });
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  });

  test("for a mail or telephone link is ignored", async () => {
    for (const href of ["mailto:a@b.c", "tel:+100"]) {
      const run = await recorded({ "index.html": html(link(href, `target="_blank"`)) });
      assert.deepEqual(run.navigations, [], href);
    }
  });
});

// The driver passes over the frame's animations after one of these, and they ran on real time.
describe("after a form post the page cancels", { skip }, () => {
  const styles = `<style>@keyframes s{to{transform:rotate(360deg)}}
#sp{width:80px;height:80px;background:linear-gradient(#a22,#247);animation:s .7s linear infinite}
#tr{width:40px;height:40px;background:#fa0;transition:width 2s linear}
input{caret-color:red}</style><div id="sp"></div><div id="tr"></div>`;
  const move = `document.getElementById("tr").style.width = "300px"`;
  const form = (inside: string) => `<form action="two.html" method="post">${inside}</form>`;
  const long = { do: "hold", ms: 900 } as TapeStep;

  /** Takes of `page` must be one, and show what `control`, which the driver settles itself, shows. */
  const asIfNot = async (page: string, control: string, steps: TapeStep[], rest = styles) => {
    const run = await recorded({ "index.html": html(page + rest) }, steps, MANY);
    const plain = await recorded({ "index.html": html(control + rest) }, steps);
    assert.deepEqual(run.navigations, []);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  };

  test("in a navigate handler, animations and the caret are shown as ever", async () => {
    const page = (handler: string) =>
      `${form(`<input id="a" name="a">`)}<script>${handler}</script>`;
    await asIfNot(
      page(`navigation.addEventListener("navigate", (e) => { e.preventDefault(); ${move}; })`),
      page(`onsubmit = (e) => { e.preventDefault(); ${move}; }`),
      [...click("#a"), { do: "type", text: "ab\n" }, long],
    );
  });

  test("with window.stop(), animations are shown as ever", async () => {
    const page = (on: string) => form("") + button(`${on}; ${move}`);
    await asIfNot(page(`document.querySelector("form").submit(); window.stop()`), page(""), [
      ...click("#go"),
      long,
    ]);
  });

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
      MANY,
    );
    const plain = await recorded(
      files(`document.querySelector("form").onsubmit = (e) => { e.preventDefault(); run(); }`),
      steps,
    );
    assert.deepEqual(run.said, []);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  });

  test("every caret colour is put back, in shadow roots and frames too", async () => {
    const own = `<input style="caret-color: red !important"><textarea></textarea>`;
    const body = `<div id="light">${own}<p contenteditable style="caret-color: blue">p</p></div>
<div id="host"></div><iframe srcdoc='${own}'></iframe>
<script>host.attachShadow({ mode: "open" }).innerHTML = '${own}';</script>`;
    const read = `const all = [light, host.shadowRoot, document.querySelector("iframe").contentDocument]
    .flatMap((root) => [...root.querySelectorAll("input,textarea,[contenteditable]")]);
  ${say(`all.map((e) => e.style.caretColor + " " + e.style.getPropertyPriority("caret-color"))`)};`;
    const [page, control] = cancelled(
      body,
      `host.shadowRoot.querySelector("input").focus(); setTimeout(() => { ${read} }, 300);`,
    );
    const steps = [...click("#go"), long];
    const run = await recorded({ "index.html": html(page) }, steps, MANY);
    const plain = await recorded({ "index.html": html(control) }, steps);
    const kept = ["red important", " "];
    assert.deepEqual(run.said, [[...kept, "blue ", ...kept, ...kept]]);
    assert.equal(run.hashes.frames, plain.hashes.frames);
  });
});

describe("a document that no request brings", { skip, concurrency: 3 }, () => {
  for (const [url, to] of [
    ["blob:", `URL.createObjectURL(new Blob(["<p>blob"], { type: "text/html" }))`],
    ["data:", `"data:text/html,<p>data"`],
    ["about:blank", `"about:blank"`],
  ] as const) {
    test(`at ${url} has a navigate event`, async () => {
      const run = await recorded({ "index.html": html(button(`location.href = ${to}`)) });
      assert.deepEqual(run.navigations, [["GET", url]]);
    });
  }
});

describe("a page that goes on after its database answers", { skip }, () => {
  test("goes to the next one on the same frame in every take", async () => {
    const script = button(`const asked = indexedDB.open("d", 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore("s");
      asked.onsuccess = () => {
        const write = asked.result.transaction("s", "readwrite");
        write.objectStore("s").put("token", "k");
        write.oncomplete = () => (location.href = "two.html");
      };`);
    // Real time decided this one, about one take in four: it takes many to see it.
    const run = await recorded({ "index.html": html(script) }, after, 24);
    assert.deepEqual(run.navigations, [["GET", "/two.html"]]);
  });
});

describe("what the new page was answered with", { skip, concurrency: 3 }, () => {
  test("is the status of its navigate event, and a page with a body is filmed", async () => {
    const run = await recorded({
      "index.html": html(link("/nope")),
      "server.mjs": server(`if (pathname === "/nope") return html("<h1>Not found</h1>", 404);`),
    });
    const [went] = run.events.filter((e) => e.kind === "navigate") as [Logged];
    assert.equal(went.status, 404);
  });

  for (const [name, href, script, said] of [
    [
      "an empty answer",
      "/nope",
      `if (pathname === "/nope") return new Response(null, { status: 404 });`,
      "/nope answered 404",
    ],
    [
      "a server that throws",
      "/boom",
      `if (pathname === "/boom") throw new Error("boom");`,
      "/boom answered 500",
    ],
  ] as const) {
    test(`is refused by name: ${name}`, async () => {
      const files = { "index.html": html(link(href)), "server.mjs": server(script) };
      assert.equal(await why(files), `step 3 (click): the page at ${said} with an empty body`);
    });
  }

  test("is refused by name: a page app/ does not have, with no server.mjs", async () => {
    const folder = app({ "index.html": html(link("missing.html")) });
    rmSync(join(folder, "server.mjs"));
    await assert.rejects(record(folder, after), {
      message: "step 3 (click): the page at /missing.html answered 404 with an empty body",
    });
  });

  for (const [name, href] of [
    ["the page itself", "/in"],
    ["a redirect on the way", "/on"],
  ] as const) {
    test(`keeps every cookie of ${name}`, async () => {
      const run = await recorded({
        "index.html": html(link(href)),
        "server.mjs": server(`const two = new Headers({ location: "/d" });
  two.append("set-cookie", "a=1; Path=/");
  two.append("set-cookie", "b=2; Path=/");
  if (pathname === "/in") return new Response(null, { status: 303, headers: two });
  if (pathname === "/on") return new Response(null, { status: 302, headers: { location: "/in" } });
  if (pathname === "/d") return html("<script>${say("document.cookie").replaceAll('"', '\\"')}</script>");`),
      });
      assert.deepEqual(run.said, ["a=1; b=2"]);
    });
  }

  test("that never comes is named, with since when", async () => {
    const files = {
      "index.html": html(link("/never")),
      "server.mjs": server(`if (pathname === "/never") await new Promise(() => {});`),
    };
    assert.match(
      await why(files, { limitMs: 8000 }),
      /^step 3 \(click\): ran past its limit of 8000 ms: waiting \d+ s for the browser to finish a navigation, still waiting for .*\/never /,
    );
  });
});
