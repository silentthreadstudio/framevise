/**
 * Every other way a page can leave, stay or half leave: the browser's word decides each, never a
 * guess, so none may run into the step's limit and each must be one take.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { covers } from "./mechanisms.ts";
import { app, click, html, type Logged, record, same, say, server, skip, TAKES } from "./pages.ts";

/** A button that runs `on`, and whatever else the page holds. */
const button = (on: string, more = "") =>
  `<button id="go">go</button>${more}<script>go.onclick = async () => { ${on} };</script>`;
const link = (href: string, more = "") => `<a id="go" href="${href}" ${more}>go</a>`;
const BLACK = html("two", "#000");
const after = [...click("#go"), { do: "hold", ms: 300 } as TapeStep];
/** Paints the page a while later: a take that goes on after what stayed shows it. */
const later = `setTimeout(() => { document.body.style.background = "#247"; ${say("'on'")}; }, 100)`;
const recorded = async (files: Record<string, string>, steps = after, count = TAKES) =>
  same({ "two.html": BLACK, "server.mjs": server(""), ...files }, steps, {}, count);

const why = async (files: Record<string, string>, more = {}) =>
  record(app({ "two.html": BLACK, ...files }), after, more).then(
    () => assert.fail("the take was recorded"),
    (error: Error) => error.message,
  );

describe(covers(
  ["back link", "first page's step back"],
  "back and forward through the Navigation API",
), { skip }, () => {
  for (const [name, call] of [
    ["back()", "navigation.back()"],
    [
      "traverseTo()",
      "navigation.traverseTo(navigation.entries()[navigation.currentEntry.index - 1].key)",
    ],
  ] as const) {
    test(`navigation.${name} goes back`, async () => {
      const two = html(`<button id="b" onclick="${call}">b</button>`, "#000");
      const run = await recorded({ "index.html": html(link("two.html")), "two.html": two }, [
        ...click("#go"),
        ...click("#b"),
        { do: "hold", ms: 300 },
      ]);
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
    const run = await recorded({ "index.html": one, "two.html": two }, [
      ...click("#go"),
      ...click("#b"),
      ...click("#go"),
    ]);
    assert.equal(run.navigations.length, 3);
  });

  for (const call of ['navigation.navigate("two.html")', "navigation.reload()"]) {
    test(`${call} loads it`, async () => {
      const run = await recorded({ "index.html": html(button(call)) }, after);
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

describe(covers(["leave"], "a link to what the browser does not show"), { skip }, () => {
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

describe(covers(["cancelled form"], "a navigation that is stopped or half made"), { skip }, () => {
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

describe(covers(["script window"], "a new window"), { skip }, () => {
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

describe(covers(["document with no request"], "a document that no request brings"), {
  skip,
}, () => {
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

describe(covers(["database wait"], "a page that goes on after its database answers"), {
  skip,
}, () => {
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

describe(covers(["answer status", "step limit named"], "what the new page was answered with"), {
  skip,
}, () => {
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
      await why(files, { limitMs: 20_000 }),
      /^step 3 \(click\): ran past its limit of 20000 ms: waiting \d+ s for the browser to finish a navigation, still waiting for .*\/never /,
    );
  });
});
