/**
 * The page's question, in the Chrome the renderer draws with: run it at each HyperFrames upgrade.
 * Skipped where bunx cannot reach the CLI or its Chrome is not there.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import { type Answer, pageScript, type Said } from "../../src/jobs/fonts/page.ts";
import { cliScript } from "./cli-script.ts";

const run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), "fv-page-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function chrome(): string | undefined {
  const root = join(homedir(), ".cache/hyperframes/chrome/chrome-headless-shell");
  if (!existsSync(root)) return undefined;
  return readdirSync(root)
    .sort()
    .reverse()
    .map((v) => join(root, v, "chrome-headless-shell-mac-arm64/chrome-headless-shell"))
    .find((path) => existsSync(path));
}

const cli = await cliScript(dir);
const exe = chrome();
const COURIER = "/System/Library/Fonts/Supplemental/Courier New.ttf";

/**
 * Waits until a page was laid out, its frames are there, and each font it declares has come or
 * failed, but for one named Slow.
 */
const SETTLED = `new Promise((go) => {
  const look = () => {
    const fonts = [...document.fonts].filter((f) => f.family !== "Slow");
    const frames = [...document.querySelectorAll("iframe")].map((f) => f.contentDocument);
    const there = (d) => d.URL === "about:srcdoc" && d.readyState === "complete";
    if (fonts.every((f) => /^(loaded|error)$/.test(f.status)) && frames.every(there)) go();
    else setTimeout(look, 50);
  };
  requestAnimationFrame(() => requestAnimationFrame(look));
})`;

/** What the page at `/` answers in the renderer's Chrome, once it is settled and `after_` ran. */
async function ask(
  html: string,
  file: (url: string, response: ServerResponse) => void,
  after_ = "",
): Promise<Answer> {
  const server = createServer((request, response) => {
    if (request.url !== "/") return file(request.url ?? "", response);
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(html);
  });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  const script = join(dir, "script.js");
  const asker = join(dir, "ask.cjs");
  writeFileSync(script, pageScript());
  writeFileSync(
    asker,
    `const [cli, exe, url, script, after] = process.argv.slice(2);
const puppeteer = require(require("module").createRequire(cli).resolve("puppeteer-core"));
(async () => {
  const browser = await (puppeteer.default ?? puppeteer).launch({ executablePath: exe, headless: "shell", pipe: true, args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 2400 });
    await page.evaluateOnNewDocument(require("fs").readFileSync(script, "utf8"));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.evaluate(${JSON.stringify(SETTLED)});
    if (after) await page.evaluate(after);
    console.log(JSON.stringify(await page.evaluate(() => window.__fvFonts())));
  } finally {
    await browser.close();
  }
})();
`,
  );
  try {
    const { port } = server.address() as AddressInfo;
    const args = [asker, cli as string, exe as string, `http://127.0.0.1:${port}/`, script, after_];
    const { stdout } = await run("node", args, { timeout: 60_000 });
    return JSON.parse(stdout) as Answer;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Every way but plain text the browser paints a letter; each in a family nobody has. */
const PAINTED: Record<string, string> = {
  Rule: `<style>#q::after{content:"or";font-family:'Zzfv Rule'}</style><hr id="q">`,
  Check: `<style>#r::before{content:"on";font-family:'Zzfv Check'}</style><input type="checkbox" id="r">`,
  Radio: `<style>#t::before{content:"on";font-family:'Zzfv Radio'}</style><input type="radio" id="t">`,
  Value: `<input value="Quick" style="font-family:'Zzfv Value'">`,
  First: `<style>#a::first-letter{font-family:'Zzfv First',serif;font-size:60px}</style><p id="a">Quick</p>`,
  Line: `<style>#b::first-line{font-family:'Zzfv Line',serif}</style><p id="b">Quick</p>`,
  Number: `<style>#c li::marker{font-family:'Zzfv Number',serif}</style><ol id="c"><li>Quick</li></ol>`,
  Marked: `<style>#d li::marker{font-family:'Zzfv Marked',serif;content:"Qg "}</style><ul id="d"><li>Quick</li></ul>`,
  Counter: `<style>#e{counter-increment:n 42}#e::before{content:counter(n);font-family:'Zzfv Counter',serif}</style><i id="e"></i>`,
  Attr: `<style>#f::before{content:attr(data-t);font-family:'Zzfv Attr',serif}</style><i id="f" data-t="Quick"></i>`,
  Contents: `<span style="display:contents;font-family:'Zzfv Contents',serif">Quick</span>`,
  Icon: `<i style="font-family:'Zzfv Icon'">&#xf015;</i>`,
  IconBefore: `<style>#g::before{content:"\\f015";font-family:'Zzfv IconBefore'}</style><i id="g"></i>`,
  Slot: `<div id="h"></div><script>h.attachShadow({mode:"closed"}).innerHTML="<slot style=\\"font-family:'Zzfv Slot',serif\\">Quick</slot>"</script>`,
  Slotted: `<div id="j">Quick</div><script>j.attachShadow({mode:"closed"}).innerHTML="<slot style=\\"font-family:'Zzfv Slotted',serif\\"></slot>"</script>`,
};

/** What draws no glyph of a font: asking about it would fail a right film. */
const UNPAINTED = `<ul style="list-style:disc"><li style="font-family:serif">x</li></ul>
<style>#u li::marker{font-family:'Zzfv Disc'}#n::first-letter{font-family:'Zzfv Empty'}</style>
<ul id="u"><li>y</li></ul><p id="n"></p><input type="checkbox" style="font-family:'Zzfv Box'">
<input type="hidden" value="v" style="font-family:'Zzfv Hid'">
<iframe style="opacity:0" srcdoc="<p style=&quot;font-family:'Zzfv Faint'&quot;>In</p>"></iframe>
<span style="display:contents;visibility:hidden;font-family:'Zzfv Unseen'">z</span>
<div style="display:none"><span style="display:contents;font-family:'Zzfv Away'">z</span></div>`;

/** Each text: its id, its style, the letters, and what the page is to say of its first family. */
const TEXTS: [string, string, string, string][] = [
  ["own", "font-family:Own,serif", "Ag", "right"],
  ["own-bold", "font-family:Own,serif;font-weight:900", "Ab", "made up"],
  ["own-italic", "font-family:Own,serif;font-style:italic", "Ac", "made up"],
  ["own-missing", "font-family:Own,serif", "Ad 漢", "lacks 漢"],
  ["own-emoji", "font-family:Own,serif", "Ae 😀", "right"],
  ["none", "font-family:'Zzfv No',serif", "Af", "gone"],
  ["shorthand", "font:20px 'Zzfv Short',serif", "Aq", "gone"],
  ["variable", "--d:'Zzfv Var',serif;font-family:var(--d)", "Ah", "gone"],
  ["mac", "font-family:'Helvetica Neue',serif", "Ai", "right"],
  ["postscript", "font-family:'HelveticaNeue-Bold',serif", "Aj", "right"],
  ["japanese", "font-family:'ヒラギノ角ゴシック',serif", "Ak", "right"],
  ["chinese-unknown", "font-family:'思源宋体x',serif", "Al", "gone"],
  ["generic", "font-family:serif", "Am", "right"],
  ["404", "font-family:F404,serif", "An", "gone"],
  ["junk", "font-family:Junk,serif", "Ao", "gone"],
  ["slow", "font-family:Slow,serif", "Ap", "gone"],
];

/** The page's other texts, each in a family nobody has, named for where it is. */
const ELSEWHERE = ["Frame", "Shadow", "Before", "Canvas"];

describe("the question asked of the page", {
  skip: cli && exe ? false : "no pinned CLI or Chrome here (offline?)",
}, () => {
  test("says which first family is gone, made up or short of letters", {
    timeout: 90_000,
  }, async () => {
    const font = readFileSync(COURIER);
    const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Own;src:url(/own.ttf)}@font-face{font-family:F404;src:url(/404.ttf)}
@font-face{font-family:Junk;src:url(/junk.ttf)}@font-face{font-family:Slow;src:url(/slow.ttf)}
#ps::before{content:"Ps";font-family:"Zzfv Before",monospace}</style>
${TEXTS.map(([id, style, text]) => `<p id="${id}" style="${style}">${text}</p>`).join("")}
<p id="ps" style="font-family:serif">x</p><div id="host"></div>
<iframe srcdoc="<p style=&quot;font-family:'Zzfv Frame',serif&quot;>In</p>"></iframe>
<p style="opacity:0;font-family:'Zzfv Hidden'">unseen</p>
<script>document.getElementById("host").attachShadow({mode:"closed"}).innerHTML="<p style=\\"font-family:'Zzfv Shadow',serif\\">Sh</p>"</script>`;
    const answer = await ask(
      html,
      (url, response) => {
        if (url === "/own.ttf") return void response.end(font);
        // It never comes.
        if (url === "/slow.ttf") return;
        if (url === "/junk.ttf") return void response.end("not a font");
        if (url === "/404.ttf") response.statusCode = 404;
        response.end("");
      },
      `(() => {
        const c = document.createElement("canvas").getContext("2d");
        c.font = "20px 'Zzfv Canvas', serif";
        c.fillText("Canvas", 0, 20);
      })()`,
    );
    assert.equal(answer.blankOk, true);
    /** The answer for the text whose letters are these: each text has its own second letter. */
    const of = (text: string) =>
      answer.said.find((s) =>
        Object.values(s.by)
          .join("")
          .includes(text[1] as string),
      );
    const told = (s: Said | undefined) => {
      if (s === undefined) return "right";
      if (!s.there) return "gone";
      const lacking = Object.entries(s.by)
        .filter(([family]) => family !== s.named[0])
        .map(([, chars]) => chars)
        .join("");
      if (lacking) return `lacks ${lacking}`;
      return s.exact ? "right" : "made up";
    };
    assert.deepEqual(
      TEXTS.map(([id, , text]) => [id, told(of(text))]),
      TEXTS.map(([id, , , want]) => [id, want]),
    );
    const gone = new Set(answer.said.filter((s) => !s.there).map((s) => s.named[0]));
    for (const where of ELSEWHERE) assert.ok(gone.has(`Zzfv ${where}`), where);
    assert.ok(!gone.has("Zzfv Hidden"), "text that is not shown is not asked about");
  });

  test("asks about every way a letter is painted, and about nothing else", {
    timeout: 90_000,
  }, async () => {
    const html = `<!doctype html><meta charset="utf-8">${Object.values(PAINTED).join("")}${UNPAINTED}`;
    const answer = await ask(html, (_, response) => {
      response.statusCode = 404;
      response.end();
    });
    const gone = answer.said.filter((s) => !s.there).map((s) => s.named[0]);
    assert.deepEqual(
      [...new Set(gone)].sort(),
      Object.keys(PAINTED)
        .map((name) => `Zzfv ${name}`)
        .sort(),
    );
  });

  test("asks a canvas and a page after the page drops every font", {
    timeout: 90_000,
  }, async () => {
    const html = `<!doctype html><p style="font-family:'Zzfv Cleared',serif">Quick</p>
<script>document.fonts.clear()</script>`;
    const answer = await ask(
      html,
      (_, response) => response.end(),
      `(() => {
        document.fonts.clear();
        const c = document.createElement("canvas").getContext("2d");
        c.font = "20px 'Zzfv Dropped', serif";
        c.fillText("Canvas", 0, 20);
      })()`,
    );
    const gone = new Set(answer.said.filter((s) => !s.there).map((s) => s.named[0]));
    assert.deepEqual([...gone].sort(), ["Zzfv Cleared", "Zzfv Dropped"]);
  });

  test("says which font its file lets the browser skip", { timeout: 90_000 }, async () => {
    const html = `<!doctype html><style>@font-face{font-family:Own;src:url(/own.ttf);
font-display:optional}</style>
<script>document.fonts.onloading = () => setTimeout(() => fetch("/go"), 300)</script>
<p style="font-family:Own,serif">Quick</p>`;
    const font = readFileSync(COURIER);
    // The browser waits 100 ms for such a font, and asks for the other 300 ms after: only then is
    // it sent, too late to be drawn.
    let send = () => {};
    const asked = new Promise<void>((go) => {
      send = go;
    });
    const answer = await ask(html, (url, response) => {
      if (url === "/go") send();
      if (url !== "/own.ttf") return void response.end();
      void asked.then(() => response.end(font));
    });
    const own = answer.said.find((s) => s.named[0] === "Own");
    assert.equal(own?.skipped, true, JSON.stringify(answer.said));
  });
});
