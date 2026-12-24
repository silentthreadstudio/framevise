/** What a page does when an animation, a transition or a view transition ends is in every take. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  app,
  BLACK,
  button,
  click,
  hold,
  html,
  link,
  record,
  same,
  say,
  server,
  skip,
} from "./pages.ts";

/** Eight takes by hand; two in the gate. */
const TAKES = Number(process.env.TAKES ?? 2);
const steps = [...click("#go"), hold(600)];

const take = (files: Record<string, string>, more = steps) =>
  same({ "two.html": BLACK, "server.mjs": server(""), ...files }, more, {}, TAKES);

const STYLE = `<style>
#box{width:100px;height:40px;background:#c33;transition:width 200ms}
.grown #box{width:300px}
.in{animation:in 300ms}
.spin{animation:in 1s infinite;width:40px;height:40px;background:#3c3}
@keyframes in{from{opacity:0}}
</style>`;

describe("animations and transitions", { skip }, () => {
  test("their events change the page on the same frame in every take", async () => {
    const { said } = await take(
      {
        "index.html": html(
          `${STYLE}<button id="go">go</button><p class="in" id="entry">entry</p><div id="box"></div><div class="spin" id="spin"></div>
        <div id="host"></div><iframe srcdoc="<style>p{animation:x 1s}@keyframes x{from{opacity:0}}</style><p>in</p>
        <script>onanimationend = () => parent.note('frame')</script>"></iframe><script>
        go.onclick = () => { document.body.classList.add("grown"); spin.remove(); };
        window.note = (what) => fetch("/r?" + encodeURIComponent(JSON.stringify(what)));
        const shadow = host.attachShadow({ mode: "closed" });
        shadow.innerHTML = "<style>p{animation:y 2s}@keyframes y{from{opacity:0}}</style><p>s</p>";
        shadow.querySelector("p").onanimationend = () => note("shadow");
        entry.onanimationend = () => { note("entry"); entry.textContent = performance.now(); };
        spin.addEventListener("animationcancel", () => note("spin cancelled"));
        box.ontransitionend = () => {
          note("grown");
          const next = document.createElement("p");
          next.className = "in";
          next.textContent = "next";
          next.onanimationend = () => { note("next"); next.textContent = Date.now(); };
          document.body.append(next);
        };
        </script>`,
        ),
      },
      [...click("#go"), hold(2200)],
    );
    for (const what of ["entry", "shadow", "frame", "grown", "next", "spin cancelled"]) {
      assert.ok(said.includes(what), `${what}: ${said.join(" ")}`);
    }
  });

  test("a transition taken back tells the page", async () => {
    const { said } = await take({
      "index.html": html(
        `${STYLE}<div id="box"></div>${button(
          `document.body.classList.add("grown");
           setTimeout(() => document.body.classList.remove("grown"), 100);`,
        )}<script>box.ontransitioncancel = () => ${say('"cancel"')};
        box.ontransitionend = () => ${say('"end"')};</script>`,
      ),
    });
    assert.ok(said.length > 0, "no event");
  });

  test("a page gone to has them too, across a transition between the two", async () => {
    const auto = "<style>@view-transition{navigation:auto}</style>";
    const { said, navigations } = await take({
      "index.html": html(`${auto}${link("two.html")}`),
      "two.html": html(
        `${auto}${STYLE}<p class="in" id="entry">two</p><script>
        entry.onanimationend = () => { ${say('"arrived"')}; entry.textContent = performance.now(); };
        </script>`,
        "#000",
      ),
    });
    assert.deepEqual(navigations, [["GET", "/two.html"]]);
    assert.deepEqual(said, ["arrived"]);
  });

  // A browser starts one a frame. Each start waited for on its own frame never let that frame end.
  test("a page whose animationstart starts another for ever is filmed", async () => {
    const { said } = await take({
      "index.html": html(
        `${STYLE}<p id="p">x</p>${button(`p.className = "in"; setTimeout(() => ${say("starts > 20")}, 400);`)}<script>
let starts = 0;
p.onanimationstart = () => {
  starts++;
  p.className = "";
  p.offsetWidth;
  p.className = "in";
};
</script>`,
      ),
    });
    // They went on past what one frame waits for. How many there were is not the same in two takes.
    assert.deepEqual(said, [true]);
  });

  // Whether the browser painted between the click and the frame that ends it was chance.
  test("one an input begins is told of as begun, as in a browser", async () => {
    const run = await same(
      {
        "server.mjs": server(""),
        "index.html": html(
          `${STYLE}<div id="box"></div>${button('box.className = "spin";')}<script>
for (const name of ["animationstart", "animationcancel"]) {
  box.addEventListener(name, () => ${say("name")});
}</script>`,
        ),
      },
      steps,
      { motion: "instant" },
      TAKES,
    );
    assert.deepEqual([...run.said].sort(), ["animationcancel", "animationstart"]);
  });

  test("a view transition calls back, and is finished on a frame", async () => {
    const { said, errors } = await take({
      "index.html": html(
        button(`
          const first = document.startViewTransition(() => { go.textContent = "one"; });
          first.finished.then(() => ${say('"first"')});
          const second = document.startViewTransition(async () => {
            await new Promise((done) => setTimeout(done, 100));
            go.textContent = "two";
          });
          await second.ready;
          ${say("go.textContent")};
          document.documentElement.animate({ opacity: [0, 1] },
            { duration: 500, pseudoElement: "::view-transition-new(root)" });
          await second.finished;
          document.body.style.background = "#247";
          ${say('"second " + performance.now()')};`),
      ),
    });
    assert.deepEqual(errors, []);
    assert.equal(said.length, 3, said.join(" "));
  });
});

/** A click on `#go` that runs `on`, and tells what `log` holds a little later. */
const logging = (on: string, more = "") =>
  html(`<button id="go">go</button><p id="p">x</p>${more}<script>
const log = [];
const L = (what) => log.push(what);
const watch = (t, k = "") => {
  for (const [name, of] of [["ucd", t.updateCallbackDone], ["ready", t.ready], ["finished", t.finished]]) {
    of.then(() => L(k + name), (error) => L(k + name + " " + error.name));
  }
};
go.onclick = () => { ${on}; setTimeout(() => ${say('log.join(", ")')}, 300); };</script>`);
const transition = async (on: string, more = "") =>
  take({ "index.html": logging(on, more) }, [...click("#go"), hold(600)]);

describe("a view transition is what the browser's is", { skip }, () => {
  test("its callback runs after the page's own microtasks, and the take says it is not shown", async () => {
    const { said, notShown } = await transition(
      `watch(document.startViewTransition(() => L("callback"))); queueMicrotask(() => L("micro"));
       L("active " + (document.activeViewTransition !== null))`,
    );
    assert.deepEqual(said, ["active true, micro, callback, ucd, ready, finished"]);
    assert.equal(notShown?.length, 1);
  });

  test("skipped, its ready rejects", async () => {
    const { said, errors } = await transition(
      `const t = document.startViewTransition(() => {}); watch(t); t.skipTransition()`,
    );
    assert.deepEqual(said, ["ready AbortError, ucd, finished"]);
    assert.deepEqual(errors, []);
  });

  test("a second one skips the first", async () => {
    const { said } = await transition(
      `watch(document.startViewTransition(() => L("A")), "a ");
       watch(document.startViewTransition(() => L("B")), "b ")`,
    );
    assert.deepEqual(said, [
      "a ready AbortError, A, a ucd, a finished, B, b ucd, b ready, b finished",
    ]);
  });

  test("two elements of one name abort it", async () => {
    const { said } = await transition(
      `watch(document.startViewTransition(() => {}))`,
      `<i style="view-transition-name:a">1</i><i style="view-transition-name:a">2</i>`,
    );
    assert.deepEqual(said, ["ready InvalidStateError, ucd, finished"]);
  });

  test("a callback that fails is reported as often as the browser reports it", async () => {
    const folder = app({
      "index.html": html(
        `<button id="go">go</button><script>go.onclick = () => {
          document.startViewTransition(() => { throw new Error("x"); }).finished.catch(() => {});
        };</script>`,
      ),
    });
    const { errors } = await record(folder, [...click("#go"), hold(300)]);
    assert.deepEqual(errors, ["x", "x"]);
  });

  test("finishes in a sandboxed frame and in one inside a shadow root", async () => {
    const inner = `const t = document.startViewTransition(() => {}); t.finished.then(() => parent.postMessage`;
    const { said } = await take(
      {
        "index.html": html(`<button id="go">go</button>
<iframe id="f" sandbox="allow-scripts" srcdoc="<p>in</p><script>onmessage = () => { ${inner}('sandboxed', '*')); };</script>"></iframe>
<div id="h"></div><script>
const shadow = h.attachShadow({ mode: "closed" });
const frame = document.createElement("iframe");
frame.srcdoc = "<p>in</p>";
shadow.append(frame);
onmessage = (e) => fetch("/r?" + encodeURIComponent(JSON.stringify(e.data)));
go.onclick = () => {
  f.contentWindow.postMessage(1, "*");
  frame.contentDocument.startViewTransition(() => {}).finished.then(() => ${say('"shadow"')});
};</script>`),
      },
      [...click("#go"), hold(900)],
    );
    assert.deepEqual([...said].sort(), ["sandboxed", "shadow"]);
  });
});

describe("the browser's clock for animations", { skip }, () => {
  test("stands still in the film's page and in the pages it goes to", async () => {
    const read = `<script>setTimeout(() => {
  const then = document.timeline.currentTime;
  setTimeout(() => ${say("document.timeline.currentTime - then")}, 300);
}, 700);</script>`;
    const { said } = await take(
      { "index.html": html(`${link("two.html")}${read}`), "two.html": html(read, "#000") },
      [hold(600), ...click("#go"), hold(1000)],
    );
    assert.deepEqual(said, [0, 0]);
  });

  // Work takes real time and no film time: a transition must not run out during it. Its 200 ms run on
  // the film's clock, so the page goes on at frame 7; one that had run out would send it on in frame 0.
  test("so a page busy as a transition starts is filmed like any other", async () => {
    const busy = html(`<p id="p" style="transition:color .2s">splash</p><script>
p.ontransitionend = () => { location.href = "two.html"; };
getComputedStyle(p).color; p.style.color = "red"; getComputedStyle(p).color;
for (let i = 0; i < 6e8; i++) Math.imul(i, i);</script>`);
    const { events } = await take({ "index.html": busy }, [hold(600)]);
    const gone = events.find((e) => e.kind === "navigate");
    assert.ok(gone && Math.abs(gone.frame - 7) <= 1, `${gone?.frame}`);
  });
});

const SPIN = `<style>@keyframes x{to{transform:rotate(1turn)}}i{display:block;width:40px;height:40px;
background:#f70;animation:x 1s linear infinite}</style><i></i>`;

describe("a frame the page takes away", { skip }, () => {
  test("by clearing its box, while its animation runs", async () => {
    const { said } = await take(
      {
        "index.html": html(`${STYLE}<button id="go">go</button><div id="d"></div><script>
go.onclick = () => { d.innerHTML = '<iframe src="embed.html"></iframe>'; go.className = "in"; };
go.onanimationend = () => { d.innerHTML = ""; ${say('"gone"')}; };</script>`),
        "embed.html": SPIN,
      },
      [...click("#go"), hold(600)],
    );
    assert.deepEqual(said, ["gone"]);
  });

  test("by itself, on hearing its animation end", async () => {
    const { said } = await take(
      {
        "index.html": html(`<iframe id="f" src="embed.html"></iframe>`),
        "embed.html": `<style>@keyframes x{from{opacity:0}}p{animation:x 1s}</style><p>in</p><script>
onanimationend = () => { parent.fetch("/r?%22gone%22"); parent.document.getElementById("f").remove(); };
</script>`,
      },
      [hold(1300)],
    );
    assert.deepEqual(said, ["gone"]);
  });
});

/** A splash screen: `script` sends it on when its animation or transition ends. */
const splash = (script: string) =>
  html(
    `${STYLE}<p class="in" id="p" style="transition:color .2s">splash</p>
<form id="f" action="two.html"></form><script>${script}</script>`,
  );

describe("a page that goes on when an ending tells it to", { skip }, () => {
  const onwards = [
    ["onanimationend", `p.onanimationend = () => { location.href = "two.html"; };`, "/two.html"],
    [
      "addEventListener",
      `p.addEventListener("animationend", () => location.assign("two.html"));`,
      "/two.html",
    ],
    [
      "transitionend",
      `p.ontransitionend = () => { location.href = "two.html"; };
       getComputedStyle(p).color; p.style.color = "red";`,
      "/two.html",
    ],
    ["a form sent then", `p.onanimationend = () => f.requestSubmit();`, "/two.html"],
    [
      "a reload",
      `p.onanimationend = () => {
         if (!sessionStorage.seen) { sessionStorage.seen = 1; location.reload(); }
       };`,
      "/",
    ],
  ] as const;
  for (const [name, script, url] of onwards) {
    test(`is filmed: ${name}`, async () => {
      const { navigations } = await take({ "index.html": splash(script) }, [hold(600)]);
      assert.deepEqual(navigations, [["GET", url]]);
    });
  }

  test("may route within its document", async () => {
    const { navigations } = await take(
      {
        "index.html": splash(`
navigation.addEventListener("navigate", (e) => { if (e.destination.url.endsWith("/in")) e.intercept(); });
p.onanimationend = () => { navigation.navigate("/in"); history.pushState(1, "", "#on"); };`),
      },
      [hold(600)],
    );
    assert.deepEqual(navigations, []);
  });
});

describe("a window named page", { skip }, () => {
  test("is a new window like any other", async () => {
    const { said, events, navigations } = await take({
      "index.html": html(
        button(`const opened = window.open("/two.html", "page"); ${say("[opened, window.name]")};`),
      ),
    });
    assert.deepEqual(said, [[null, ""]]);
    assert.deepEqual(navigations, []);
    assert.equal(events.filter((e) => e.kind === "open").length, 1);
  });

  test("a link to it is refused", async () => {
    await assert.rejects(
      take({ "index.html": html(link("two.html", 'target="page"')) }),
      /opened a new window for \/two\.html; .*target="page" in app\/$/,
    );
  });

  test("a refusal shows a window's name without what breaks or reorders a line", async () => {
    const name = "x&#10;OK&#x200F;: take&#x2028; passed&#27;[31m&#x202E;";
    await assert.rejects(take({ "index.html": html(link("two.html", `target="${name}"`)) }), {
      message: /target="xOK: take passed\[31m" in app\/$/,
    });
  });
});
