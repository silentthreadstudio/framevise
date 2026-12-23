import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { covers } from "./mechanisms.ts";
import { button, click, enter, hold, html, recorded, same, say, server, skip } from "./pages.ts";

/**
 * A post the page cancels, in a `navigate` handler or with `window.stop()`, shows what the same page
 * shows when it never asks to go.
 */
describe(covers(["cancelled form"], "a form post the page does not let go"), { skip }, () => {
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
