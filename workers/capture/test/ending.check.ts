/** What a page does when an animation, a transition or a view transition ends is in every take. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BLACK, button, click, hold, html, link, same, say, server, skip } from "./pages.ts";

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
    const { said } = await take({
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
    });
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

  test("a page may go on when an animation ends", async () => {
    const { navigations } = await take(
      {
        "index.html": html(
          `${STYLE}<p class="in" id="entry">splash</p><script>
        entry.onanimationend = () => { location.href = "two.html"; };</script>`,
        ),
      },
      [hold(600)],
    );
    assert.deepEqual(navigations, [["GET", "/two.html"]]);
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
      /opened a new window for \/two\.html/,
    );
  });
});
