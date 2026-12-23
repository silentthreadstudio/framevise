/**
 * Pages that go on when an animation or transition ends, in a take that ends each at once
 * (`motion: "instant"`). What a take of the same pages recorded before endings were the recorder's
 * to time, it records now: only a loop is refused. On the film's clock: `motion.check.ts`.
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { type Browser, chromium } from "playwright-core";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { click, hold, same, server, skip } from "./pages.ts";

/** Eight takes by hand; two in the gate. */
const TAKES = Number(process.env.TAKES ?? 2);

const doc = (body: string) =>
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;font:30px sans-serif}
button,a,input{display:block;width:200px;height:60px}@keyframes f{from{opacity:0}}
@keyframes o{to{opacity:0}}.out{animation:o 300ms forwards}</style>${body}`;

/** A page that goes to `to` when its logo has faded in. */
const logo = (to: string) =>
  doc(`<p style="animation:f 1.2s" onanimationend="location.href='${to}'">logo</p>`);
const timer = (to: string) =>
  doc(
    `<p style="animation:f 1.2s">logo</p><script>setTimeout(()=>{location.href='${to}'},1200)</script>`,
  );
/** The common transition between pages: fade out, then go. */
const fading = (to: string) =>
  doc(`<a id="go" href="${to}">on</a><script>go.onclick=(e)=>{e.preventDefault();
document.body.className="out";document.body.onanimationend=()=>{location.href=go.href}}</script>`);
const fadeOut = (more = "") =>
  doc(`${more}<button id="go">next</button><script>go.onclick=()=>{document.body.className="out"};
document.body.onanimationend=()=>{location.href="/next.html"}</script>`);
const next = doc("next");

const take = (files: Record<string, string>, steps: TapeStep[]) =>
  same({ "server.mjs": server(""), ...files }, steps, { motion: "instant" }, TAKES);

const press = (selector: string): TapeStep[] => [...click(selector), hold(500)];
const wentTo = (navigations: unknown[][]) => navigations.map(([, url]) => url);

describe("pages that go on by their endings", { skip }, () => {
  const records: [string, Record<string, string>, TapeStep[], string[]][] = [
    [
      "a fade-out between pages, used twice",
      { "index.html": fading("/two.html"), "two.html": fading("/three.html"), "three.html": next },
      [...press("#go"), ...press("#go")],
      ["/two.html", "/three.html"],
    ],
    [
      "two splash screens in a row",
      { "index.html": logo("/b.html"), "b.html": logo("/c.html"), "c.html": next },
      [hold(1500)],
      ["/b.html", "/c.html"],
    ],
    [
      "a splash and then a timer",
      { "index.html": logo("/b.html"), "b.html": timer("/c.html"), "c.html": next },
      [hold(3000)],
      ["/b.html", "/c.html"],
    ],
    [
      "a timer and then a splash",
      { "index.html": timer("/b.html"), "b.html": logo("/c.html"), "c.html": next },
      [hold(3000)],
      ["/b.html", "/c.html"],
    ],
    [
      "a splash, then a click that fades out",
      { "index.html": logo("/home.html"), "home.html": fadeOut(), "next.html": next },
      [hold(600), ...press("#go")],
      ["/home.html", "/next.html"],
    ],
    [
      "a splash, a tab within the page, then a click that fades out",
      {
        "index.html": logo("/home.html"),
        "home.html": fadeOut(`<a id="tab" href="#two">tab</a>`),
        "next.html": next,
      },
      [hold(600), ...press("#tab"), ...press("#go")],
      ["/home.html", "/next.html"],
    ],
    [
      "a fade-out with no splash before it",
      { "index.html": fadeOut(), "next.html": next },
      press("#go"),
      ["/next.html"],
    ],
    [
      "a splash, a link, and a splash again",
      {
        "index.html": logo("/home.html"),
        "home.html": doc(`<a id="go" href="/fade.html">on</a>`),
        "fade.html": logo("/next.html"),
        "next.html": next,
      },
      [hold(600), ...press("#go")],
      ["/home.html", "/fade.html", "/next.html"],
    ],
    [
      "a splash and a timer on the page after",
      {
        "index.html": logo("/home.html"),
        "home.html": doc(`<script>setTimeout(()=>{location.href='/next.html'},800)</script>home`),
        "next.html": next,
      },
      [hold(2000)],
      ["/home.html", "/next.html"],
    ],
    [
      "a splash, then a form typed into whose page fades out",
      {
        "index.html": logo("/home.html"),
        "home.html": doc(`<input id="q"><script>q.onkeydown=(e)=>{if(e.key==="Enter")
document.body.className="out"};document.body.onanimationend=()=>{location.href="/next.html"}</script>`),
        "next.html": next,
      },
      [hold(600), ...click("#q"), { do: "type", text: "hi\n" }, hold(700)],
      ["/home.html", "/next.html"],
    ],
    [
      "the same pages left the same way again after a step of the tape",
      { "index.html": fading("/two.html"), "two.html": fading("/") },
      [...press("#go"), ...press("#go"), ...press("#go")],
      ["/two.html", "/", "/two.html"],
    ],
  ];
  for (const [name, files, steps, urls] of records) {
    test(`records ${name}`, async () => {
      const { navigations } = await take(files, steps);
      assert.deepEqual(wentTo(navigations), urls);
    });
  }

  test("refuses a loop by the names of its pages and the one to give a timer", async () => {
    const files = {
      "index.html": logo("a.html"),
      "a.html": logo("b.html"),
      "b.html": logo("a.html"),
    };
    await assert.rejects(take(files, [hold(900)]), {
      message: /a loop, \/a\.html, \/b\.html, go on .*from a timer in \/a\.html instead$/,
    });
  });

  test("refuses a page that reloads itself that way for ever", async () => {
    await assert.rejects(take({ "index.html": logo("/") }, [hold(600)]), {
      message: /this page reloads itself each time .*; go on from a timer in \/ instead$/,
    });
  });

  test("records a page that goes there and back once by itself", async () => {
    const once = doc(`<main onanimationend="if(!sessionStorage.n){sessionStorage.n=1;
location.href='/b.html'}" style="animation:f 1.2s">a</main>`);
    const { navigations } = await take({ "index.html": once, "b.html": logo("/") }, [hold(2000)]);
    assert.deepEqual(wentTo(navigations), ["/b.html", "/"]);
  });

  test("records a handler that changes its page and asks the server before going", async () => {
    const busy = doc(`<main id="m" style="animation:f 1.2s" onanimationend="m.textContent=
'leaving '+performance.now();fetch('/ping').then(()=>m.textContent='answered');
location.href='/b.html'">a</main>`);
    const { navigations } = await take({ "index.html": busy, "b.html": next }, [hold(1500)]);
    assert.deepEqual(wentTo(navigations), ["/b.html"]);
  });

  /** A page that starts a fade from a timer and reloads at its end, again and again. */
  const reloading = doc(`<p id="p" style="width:200px;height:60px">page</p>
<script>setTimeout(()=>{p.className="out";p.onanimationend=()=>location.reload()},1000)</script>`);

  test("counts a wait of the tape between two such hops", async () => {
    const { navigations } = await take({ "index.html": reloading }, [hold(900), hold(1000)]);
    assert.deepEqual(wentTo(navigations), ["/", "/"]);
  });

  test("counts an input that a hop arrives just before", async () => {
    const steps: TapeStep[] = [hold(1426), { do: "move", to: { page: "#p" }, ms: 100 }];
    const { navigations } = await take({ "index.html": reloading }, steps);
    assert.deepEqual(wentTo(navigations), ["/", "/"]);
  });
});

describe("a splash screen is on a frame before it goes", { skip }, () => {
  let browser: Browser | undefined;
  after(() => browser?.close());

  const box = "width:100px;height:100px;background:#fff;margin:40px";
  const red = "<style>body{background:#c00}</style>";
  const faded = `${red}<div id="logo" style="${box};animation:f 1.2s"></div>`;
  const splashes = {
    onanimationend: `${faded}<script>logo.onanimationend=()=>{location.href="/home.html"}</script>`,
    addEventListener: `${faded}<script>logo.addEventListener("animationend",
()=>{location.href="/home.html"})</script>`,
    transitionend: `${red}<div id="logo" style="${box};opacity:0;transition:opacity 1.2s"></div>
<script>logo.addEventListener("transitionend",()=>{location.href="/home.html"});
requestAnimationFrame(()=>requestAnimationFrame(()=>{logo.style.opacity=1}))</script>`,
  };
  const home = doc(`<style>body{background:#00c;animation:f 400ms}</style>home`);

  /** Whether a frame's lower corner of the page is the splash's red. */
  async function isRed(frame: string): Promise<boolean> {
    browser ??= await chromium.launch();
    const page = await browser.newPage();
    const [r = 0, g = 0] = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      context.drawImage(image, 0, 0);
      const at = [Math.floor(image.width * 0.9), Math.floor(image.height * 0.95)] as const;
      return [...context.getImageData(...at, 1, 1).data];
    }, `data:image/jpeg;base64,${frame}`);
    await page.close();
    return r > 150 && g < 80;
  }

  for (const [name, splash] of Object.entries(splashes)) {
    for (const reached of ["first", "after a click"]) {
      test(`${name}, ${reached}`, async () => {
        const first = reached === "first";
        const files = first
          ? { "index.html": doc(splash), "home.html": home }
          : {
              "index.html": doc(`<a id="go" href="/splash.html">go</a>`),
              "splash.html": doc(splash),
              "home.html": home,
            };
        const run = await take(files, [...(first ? [] : click("#go")), hold(600)]);
        const gone = run.events.find((e) => e.kind === "navigate" && e.url === "/home.html");
        assert.ok(gone && gone.frame > 0, "it went to the home page");
        assert.ok(await isRed(run.frame(gone.frame - 1)), "the splash is on the frame before");
      });
    }
  }
});
