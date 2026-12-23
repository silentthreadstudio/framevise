/**
 * The page's question, in the Chrome the renderer draws with: run it at each HyperFrames upgrade.
 * Skipped where bunx cannot reach the CLI or its Chrome is not there.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import { type Answer, pageScript, type Said } from "../../src/jobs/fonts/page.ts";
import { DEFAULT_HYPERFRAMES_VERSION } from "../../src/jobs/index.ts";

const run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), "fv-page-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** The pinned CLI's own script, to load puppeteer from; its path is told by a preload. */
async function cliScript(): Promise<string | undefined> {
  const out = join(dir, "cli");
  const tell = `import { realpathSync, writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(out)}, realpathSync(process.argv[1]));`;
  await run("bunx", [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "--version"], {
    env: {
      ...process.env,
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(tell)}`,
    },
    timeout: 60_000,
  }).catch(() => {});
  return existsSync(out) ? readFileSync(out, "utf8") : undefined;
}

function chrome(): string | undefined {
  const root = join(homedir(), ".cache/hyperframes/chrome/chrome-headless-shell");
  if (!existsSync(root)) return undefined;
  return readdirSync(root)
    .sort()
    .reverse()
    .map((v) => join(root, v, "chrome-headless-shell-mac-arm64/chrome-headless-shell"))
    .find((path) => existsSync(path));
}

const cli = await cliScript();
const exe = chrome();
const COURIER = "/System/Library/Fonts/Supplemental/Courier New.ttf";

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
    const server = createServer((request, response) => {
      if (request.url === "/own.ttf") return response.end(font);
      if (request.url === "/slow.ttf") return setTimeout(() => response.end(font), 30_000);
      if (request.url === "/junk.ttf") return response.end("not a font");
      if (request.url === "/404.ttf") response.statusCode = 404;
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(request.url === "/" ? html : "");
    });
    await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
    const ask = join(dir, "ask.cjs");
    writeFileSync(join(dir, "script.js"), pageScript());
    writeFileSync(
      ask,
      `const [cli, exe, url, script] = process.argv.slice(2);
const puppeteer = require(require("module").createRequire(cli).resolve("puppeteer-core"));
(async () => {
  const browser = await (puppeteer.default ?? puppeteer).launch({ executablePath: exe, headless: "shell", pipe: true, args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 2400 });
    await page.evaluateOnNewDocument(require("fs").readFileSync(script, "utf8"));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await new Promise((go) => setTimeout(go, 800));
    await page.evaluate(() => {
      const c = document.createElement("canvas").getContext("2d");
      c.font = "20px 'Zzfv Canvas', serif";
      c.fillText("Canvas", 0, 20);
    });
    console.log(JSON.stringify(await page.evaluate(() => window.__fvFonts())));
  } finally {
    await browser.close();
  }
})();
`,
    );
    let answer: Answer;
    try {
      const { port } = server.address() as AddressInfo;
      const args = [ask, cli as string, exe as string, `http://127.0.0.1:${port}/`];
      const { stdout } = await run("node", [...args, join(dir, "script.js")], { timeout: 60_000 });
      answer = JSON.parse(stdout) as Answer;
    } finally {
      server.closeAllConnections();
      server.close();
    }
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
});
