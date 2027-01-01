/**
 * The real CLI renders, with the font source played by a server on this Mac: run it at each
 * HyperFrames upgrade, since the engine hears of fonts from the CLI's own process. Skipped when
 * bunx cannot reach the CLI (offline).
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { FONT_PRELOAD } from "../../src/jobs/fonts/preload.ts";
import { KEPT_FONTS } from "../../src/jobs/fonts/serve.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  HYPERFRAMES_KIND,
  type HyperframesOptions,
  type HyperframesOutput,
  hyperframesRunner,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { runMs } from "../helpers/spawning.ts";
import { tempJournal } from "../journal/adapters.ts";
import { cliScript } from "./cli-script.ts";
import { IDLE, SPAWNS } from "./helpers.ts";

const spawn = SPAWNS[0]?.spawn as Spawn;
const VERSION = DEFAULT_HYPERFRAMES_VERSION;
const dir = mkdtempSync(join(tmpdir(), "fv-fonts-"));
const cli = await cliScript(dir);

/** A real web font: one the CLI's package ships, as the bytes of a woff2 file. */
function shipped(): Buffer {
  const dist = join(dirname(cli as string), "..", "dist");
  for (const name of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    if (!name.endsWith(".js")) continue;
    const text = readFileSync(join(dist, name), "utf8");
    const found = /"@fontsource\/inter:400:normal", "data:font\/woff2;base64,([^"]+)"/.exec(text);
    if (found) return Buffer.from(found[1] as string, "base64");
  }
  throw new Error("the CLI ships no Inter any more");
}

/** GSAP as the CLI ships it. */
const gsap = () =>
  readFileSync(join(dirname(cli as string), "..", "dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js"));

/** A page whose timeline is `tweens` over `seconds`, moving `#t`. */
const timeline = (seconds: number, tweens: string) =>
  page("sans-serif", {
    body:
      '<div id="t">Ag</div><script src="gsap.min.js"></script><script>window.__timelines={};' +
      `const tl=gsap.timeline({paused:true});${tweens};tl.set({},{},${seconds});` +
      "window.__timelines.main=tl;</script>",
  }).replace('data-duration="0.1"', `data-duration="${seconds}"`);

const page = (family: string, { css = "", head = "", body = "", style = "" } = {}) =>
  `<!doctype html>
<html lang="en"><head>${head}<style>${css}</style></head><body style="margin: 0">
<div id="root" data-composition-id="main" data-start="0" data-duration="0.1" data-width="160"
data-height="64" style="position: absolute; inset: 0; background: #123456; color: #fff;
font-size: 24px; ${family ? `font-family: ${family};` : ""}${style}">Ag Rail${body}</div>
</body></html>
`;

describe("a web font, with the real CLI", {
  skip: cli ? false : `bunx cannot reach hyperframes@${VERSION} (offline?)`,
}, () => {
  let font: Buffer;
  /** Whether the source answers, and what it was asked. */
  const source = { off: false, junk: false };
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "", "http://localhost");
    asked.push(url.href);
    response.setHeader("access-control-allow-origin", "*");
    if (!url.pathname.startsWith("/fonts.googleapis.com/")) {
      // "Zz Two" has a bold file that is rubbish inside.
      if (!source.junk && !url.pathname.endsWith("/bold.woff2")) return response.end(font);
      // A file with a true woff2 header and rubbish inside.
      const junk = Buffer.from(font);
      junk.fill(7, 48);
      return response.end(junk);
    }
    const family = url.searchParams.get("family")?.split(":")[0] ?? "";
    if (family.includes("Nowhere")) response.statusCode = 400;
    const face = (weight: number, file: string) =>
      `@font-face { font-family: '${family}'; font-style: normal; font-weight: ${weight}; ` +
      `src: url(https://fonts.gstatic.com/s/zzfv/v1/${file}.woff2) format('woff2'); }`;
    const two = family === "Zz Two" ? face(700, "bold") : "";
    return response.end(face(400, "a") + two);
  });
  const here = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fontFetch = async (url: string) => {
    if (source.off) throw new TypeError("fetch failed");
    const to = new URL(url);
    return fetch(`${here()}/${to.hostname}${to.pathname}${to.search}`);
  };
  const before_ = process.env.HYPERFRAMES_FONT_CACHE_DIR;

  before(async () => {
    font = shipped();
    await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  });
  after(async () => {
    if (before_ === undefined) delete process.env.HYPERFRAMES_FONT_CACHE_DIR;
    else process.env.HYPERFRAMES_FONT_CACHE_DIR = before_;
    server.closeAllConnections();
    await new Promise((go) => server.close(go));
    rmSync(dir, { recursive: true, force: true });
  });

  let films = 0;
  /** A film of one page, with a new renderer cache, so nothing is known from before. */
  function film(html: string, files: Record<string, string | Buffer> = {}) {
    const at = join(dir, `film-${++films}`);
    mkdirSync(join(at, "project", "fonts"), { recursive: true });
    writeFileSync(join(at, "project", "index.html"), html);
    for (const [name, body] of Object.entries(files)) {
      writeFileSync(join(at, "project", name), body);
    }
    process.env.HYPERFRAMES_FONT_CACHE_DIR = join(at, "cache");
    Object.assign(source, { off: false, junk: false });
    asked.length = 0;
    const frames = join(at, "16x9.noindex");
    const render = async (options: HyperframesOptions = {}, kept = true, to = 3) => {
      const { path, cleanup } = tempJournal();
      const journal = openJournal(path);
      const scheduler = createScheduler({
        journal,
        runners: [hyperframesRunner({ fontFetch, ...options })],
        machine: { memBudgetGb: 11 },
        spawn,
        headroom: IDLE,
      });
      try {
        const input = {
          project: join(at, "project"),
          runners: { hyperframes: VERSION },
          fps: 30,
          from: 0,
          to,
          frames,
          ...(kept && { film: at }),
        };
        const done = await scheduler.submit({ film: "fonts", kind: HYPERFRAMES_KIND, input }).done;
        const found = (done.output as HyperframesOutput | undefined)?.fonts;
        return { ...done.job, standIns: found?.standIns ?? [], notes: found?.notes ?? [] };
      } finally {
        await scheduler.close();
        journal.close();
        cleanup();
      }
    };
    const pictures = () =>
      existsSync(frames)
        ? Buffer.concat(
            readdirSync(frames)
              .filter((f) => f.endsWith(".png"))
              .sort()
              .map((f) => readFileSync(join(frames, f))),
          )
        : Buffer.alloc(0);
    const redraw = () => rmSync(frames, { recursive: true, force: true });
    return { at, frames, render, pictures, redraw };
  }

  test("asks the page before every picture, and draws the same bytes as without", {
    timeout: 120_000,
  }, async () => {
    const face = '@font-face { font-family: "Own"; src: url("fonts/own.ttf"); }';
    const ttf = readFileSync("/System/Library/Fonts/Supplemental/Courier New.ttf");
    const f = film(page("Own", { css: face }), { "fonts/own.ttf": ttf });
    const bare = await f.render({}, false);
    assert.equal(bare.status, "done", bare.reason);
    const without = f.pictures();
    f.redraw();
    const job = await f.render();
    assert.equal(job.status, "done", job.reason);
    assert.ok(without.equals(f.pictures()));
    assert.deepEqual(asked, []);
  });

  test("keeps the family with the film, and draws from it with no network", {
    timeout: 120_000,
  }, async () => {
    const f = film(page("'Zzfv Test', serif"));
    const first = await f.render();
    assert.equal(first.status, "done", first.reason);
    assert.ok(asked.length > 0 && asked.every((url) => !url.includes("text=")), asked.join());
    assert.ok(existsSync(join(f.at, KEPT_FONTS, "zzfv-test", "whole.css")));
    const drawn = f.pictures();
    f.redraw();
    source.off = true;
    const again = await f.render();
    assert.equal(again.status, "done", again.reason);
    assert.ok(drawn.equals(f.pictures()));
  });

  test("draws a page's Google link from the film, Chrome kept from the two hosts", {
    timeout: 120_000,
  }, async () => {
    const link =
      '<link href="https://fonts.googleapis.com/css2?family=Zzfv+Test&display=swap" ' +
      'rel="stylesheet">';
    const plain = film(page("'Zzfv Test', serif"));
    assert.equal((await plain.render()).status, "done");
    const linked = film(page("'Zzfv Test', serif", { head: link }));
    const job = await linked.render();
    assert.equal(job.status, "done", job.reason);
    assert.ok(plain.pictures().equals(linked.pictures()));
  });

  test("a picture nothing asked the page about is not done", { timeout: 120_000 }, async () => {
    const stub = join(dir, "stub.mjs");
    writeFileSync(
      stub,
      `import { mkdirSync, writeFileSync } from "node:fs";
const out = process.argv[process.argv.indexOf("--output") + 1];
mkdirSync(out, { recursive: true });
for (let k = 1; k <= 3; k++) writeFileSync(out + "/frame_00000" + k + ".png", "");
`,
    );
    const f = film(page("serif"));
    const job = await f.render({ cli: () => [process.execPath, stub], askPage: true });
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /could not check the fonts of this render/);
    assert.equal(f.pictures().length, 0);
    // The real reason: here what is loaded into the CLI cannot start in it.
    const node = await f.render({ cli: () => ["node", stub], askPage: true });
    assert.match(node.reason ?? "", /does not let framevise ask \(.*puppeteer-core/);
    assert.doesNotMatch(node.reason ?? "", /pin HyperFrames/);
  });

  test("asks behind a proxy that refuses this Mac's own addresses", {
    timeout: 120_000,
  }, async () => {
    const seen: string[] = [];
    const proxy = createServer((request, response) => {
      seen.push(request.url ?? "");
      response.statusCode = 403;
      response.end("blocked by the office proxy");
    });
    proxy.on("connect", (request, socket) => {
      seen.push(request.url ?? "");
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await new Promise<void>((go) => proxy.listen(0, "127.0.0.1", go));
    const at = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const names = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];
    const set = [...names, ...names.map((n) => n.toLowerCase()), "NODE_USE_ENV_PROXY"];
    const before = set.map((name) => [name, process.env[name]] as const);
    try {
      for (const name of set) process.env[name] = /no_proxy/i.test(name) ? "example.com" : at;
      process.env.NODE_USE_ENV_PROXY = "1";
      const job = await film(page("serif")).render();
      assert.equal(job.status, "done", job.reason);
      assert.deepEqual(
        seen.filter((url) => /\/[0-9a-f]{32}\//.test(url)),
        [],
      );
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      proxy.closeAllConnections();
      proxy.close();
    }
  });

  // A document's and a form's own names hide its properties from a script.
  const HIDING: [string, string][] = [
    ...["fonts", "createTreeWalker", "styleSheets", "adoptedStyleSheets", "head"].map(
      (n): [string, string] => [`an img named ${n}`, `<img name="${n}" alt="">`],
    ),
    [
      "a form whose fields are named as its properties",
      "<form style='display:contents'>Ag" +
        [
          "shadowRoot",
          "localName",
          "parentElement",
          "getRootNode",
          "checkVisibility",
          "textContent",
        ]
          .map((n) => `<input type="hidden" name="${n}">`)
          .join("") +
        "</form>",
    ],
    ["an img named host beside bare text", '<img name="host" alt="">'],
  ];
  for (const [name, body] of HIDING) {
    test(`asks a page with ${name}`, { timeout: 120_000 }, async () => {
      const css = ".w{display:contents} .w::first-line{font-weight:700}";
      const f = film(page("'Zz Nowhere', serif", { css, body: `<div class="w">Ag${body}</div>` }));
      const job = await f.render();
      assert.equal(job.status, "done", job.reason);
      assert.match(job.standIns.join(), /Zz Nowhere is on neither/);
    });
  }

  test("says why where the question fails in the page all the same", {
    timeout: 120_000,
  }, async () => {
    const body = script('String.prototype.normalize=()=>{throw new Error("mine")}');
    const job = await film(page("serif", { body })).render();
    assert.equal(job.status, "failed");
    assert.match(job.reason ?? "", /the question failed in the page \(Error: mine\)/);
    assert.doesNotMatch(job.reason ?? "", /update framevise/);
  });

  // The renderer takes one picture for a stretch where the timeline holds still.
  const HELD: [string, number, string][] = [
    ["holds still after a move", 2, 'tl.from("#t",{x:-60,duration:.4},0)'],
    [
      "holds still twice",
      3,
      'tl.from("#t",{x:-60,duration:.4},0);tl.to("#t",{x:40,duration:.4},1.4)',
    ],
    ["never moves", 1, ""],
  ];
  for (const [name, seconds, tweens] of HELD) {
    test(`draws a GSAP film that ${name}`, { timeout: 120_000 }, async () => {
      const f = film(timeline(seconds, tweens), { "gsap.min.js": gsap() });
      const job = await f.render({}, true, seconds * 30);
      assert.equal(job.status, "done", job.reason);
      assert.deepEqual(job.standIns, []);
      assert.equal(readdirSync(f.frames).filter((n) => n.endsWith(".png")).length, seconds * 30);
    });
  }

  // Nine cases that drew the wrong font without a word, and right ones that failed.
  const Z = "'Zzfv Test', serif";
  const N = "'Zzfv Nowhere'";
  const root = 'document.getElementById("root")';
  const script = (code: string) => `<script>${code}</script>`;
  const own = '@font-face { font-family: "Own"; src: url("fonts/own.ttf"); }';
  const ttf = () => ({
    "fonts/own.ttf": readFileSync("/System/Library/Fonts/Supplemental/Courier New.ttf"),
  });
  type Case = [
    name: string,
    html: string,
    network: "online" | "offline",
    sentence?: RegExp | undefined,
    files?: () => Record<string, Buffer | string>,
  ];
  const CASES: Case[] = [
    ["a family not downloaded", page(Z), "offline", /Zzfv Test 400 could not be fetched/],
    [
      "Inter italic",
      page("Inter, sans-serif", { style: "font-style: italic" }),
      "offline",
      /Inter 400 italic/,
    ],
    [
      "Inter 600 by a variable",
      page("Inter, sans-serif", { css: ":root{--w:600}", style: "font-weight: var(--w)" }),
      "offline",
      /Inter 600/,
    ],
    [
      "Inter 600 by a script",
      page("Inter, sans-serif", { body: script(`${root}.style.fontWeight=600`) }),
      "offline",
      /Inter 600/,
    ],
    [
      "Noto Serif, the Mac has a namesake",
      page("'Noto Serif', serif"),
      "offline",
      /Noto Serif 400/,
    ],
    ["a family named in Chinese", page("'思源宋体', serif"), "offline", /思源宋体/],
    [
      "nobody has it, font shorthand",
      page("", { style: `font: 24px ${N}, serif` }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "nobody has it, a variable",
      page("var(--d)", { css: `:root{--d:${N}, serif}` }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "set only in style.css",
      page("", { head: '<link rel="stylesheet" href="style.css">' }),
      "online",
      /Zzfv Test is on neither/,
      () => ({ "style.css": `#root{font-family:${Z}}` }),
    ],
    [
      "set only by a script",
      page("serif", { body: script(`${root}.style.fontFamily="Zzfv Test, serif"`) }),
      "online",
      /Zzfv Test is on neither/,
    ],
    [
      "on a canvas",
      page("serif", {
        body: `<canvas id="c"></canvas>${script(`const x=document.getElementById("c").getContext("2d");x.font="20px ${N}, serif";x.fillText("Hi",0,20)`)}`,
      }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "the film's own font, then one not downloaded",
      page(`Own, ${Z}`, { css: own }),
      "offline",
      undefined,
      ttf,
    ],
    [
      "the film's own font, then Arial, at 600",
      page("Own, Arial, sans-serif", { css: own, style: "font-weight: 600" }),
      "offline",
      undefined,
      ttf,
    ],
    [
      "a drop cap of a family not downloaded",
      page("serif", { css: `#root::first-letter{font-family:${Z};font-size:40px}` }),
      "offline",
      /Zzfv Test 400 could not be fetched/,
    ],
    [
      "a counter",
      page("serif", {
        css: `i{counter-increment:n 42}i::before{content:counter(n);font-family:${N}}`,
        body: "<i></i>",
      }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "a list marker",
      page("serif", { css: `li::marker{font-family:${N}}`, body: "<ol><li>x</li></ol>" }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "text in display:contents",
      page("serif", { body: `<span style="display:contents;font-family:${N}">Ag</span>` }),
      "online",
      /Nowhere is on neither/,
    ],
    [
      "an icon font whose file is missing",
      page("serif", {
        css: '@font-face{font-family:Icons;src:url("fonts/none.ttf")}i::before{content:"\\f015";font-family:Icons}',
        body: "<i></i>",
      }),
      "online",
      /Icons 400 italic could not be read from fonts\/none\.ttf/,
    ],
    ["Inter with an arrow and a tick", page("Inter, sans-serif", { body: " → ✓" }), "offline"],
    ["Inter 400", page("Inter, sans-serif"), "offline"],
    ["Helvetica", page("Helvetica, sans-serif"), "offline"],
    ["Georgia", page("Georgia, serif"), "offline"],
    ["Menlo", page("Menlo, monospace"), "offline"],
    ["sans-serif", page("sans-serif"), "offline"],
    ["an arrow the font lacks", page("'League Gothic', serif", { body: " 思" }), "online"],
  ];
  for (const [name, html, network, sentence, files] of CASES) {
    test(`${sentence ? "names" : "passes"}: ${name}, ${network}`, {
      timeout: 120_000,
    }, async () => {
      const f = film(html, files?.());
      source.off = network === "offline";
      const job = await f.render();
      assert.equal(job.status, "done", job.reason);
      if (!sentence) return assert.deepEqual(job.standIns, []);
      assert.match(job.standIns.join("\n"), sentence);
    });
  }

  // A family with one good file and one bad one is there, and still draws some text in another.
  const faces = (...given: [src: string, more?: string][]) =>
    given.map(([src, more = ""]) => `@font-face{font-family:Own;src:${src};${more}}`).join("");
  const GOOD = 'url("fonts/own.ttf")';
  const LOST = 'url("fonts/none.ttf")';
  const bold = faces([GOOD, "font-weight:400"], [LOST, "font-weight:700"]);
  const BROKEN: [string, string, string, RegExp | undefined][] = [
    ["a bold file that is not there", bold, " <b>Bold</b>", /Own 700.*fonts\/none\.ttf/],
    [
      "a bold file that is rubbish",
      faces([GOOD, "font-weight:400"], ['url("fonts/junk.ttf")', "font-weight:700"]),
      " <b>Bold</b>",
      /Own 700.*fonts\/junk\.ttf/,
    ],
    [
      "an italic file that is not there",
      faces([GOOD], [LOST, "font-style:italic"]),
      " <i>It</i>",
      /Own 400 italic.*fonts\/none\.ttf/,
    ],
    [
      "one of two unicode-range files that is not there",
      faces([GOOD, "unicode-range:U+41-5A,U+61-7A"], [LOST, "unicode-range:U+30-39"]),
      " 2026",
      /Own 400.*fonts\/none\.ttf/,
    ],
    ["a lost bold file no text needs", bold, "", undefined],
    [
      "a lost unicode-range file no text needs",
      faces([GOOD, "unicode-range:U+41-5A,U+61-7A"], [LOST, "unicode-range:U+30-39"]),
      "",
      undefined,
    ],
    [
      "a lost bold file and an arrow no file holds",
      faces([GOOD, "font-weight:400"], [LOST, "font-weight:700"]),
      " \u{e000}",
      undefined,
    ],
    ["a lost first source with a good second", faces([`${LOST},${GOOD}`]), "", undefined],
  ];
  for (const [name, css, body, sentence] of BROKEN) {
    test(`${sentence ? "names" : "passes"}: ${name}`, { timeout: 120_000 }, async () => {
      const f = film(page("Own, serif", { css, body }), {
        "fonts/own.ttf": readFileSync("/System/Library/Fonts/Supplemental/Courier New.ttf"),
        "fonts/junk.ttf": "not a font",
      });
      const job = await f.render();
      assert.equal(job.status, "done", job.reason);
      if (!sentence) return assert.deepEqual(job.standIns, []);
      assert.match(job.standIns.join("\n"), sentence);
      assert.deepEqual(job.notes, []);
    });
  }

  test("names a web family one of whose files cannot be read", { timeout: 120_000 }, async () => {
    const f = film(page("'Zz Two', serif", { body: " <b>Bold</b>" }));
    const job = await f.render();
    assert.equal(job.status, "done", job.reason);
    assert.match(job.standIns.join(), /Zz Two 700 could not be fetched/);
    assert.equal(existsSync(join(f.at, KEPT_FONTS, "zz-two")), false);
  });

  test("names a font the browser cannot read, and fetches it again next time", {
    timeout: 120_000,
  }, async () => {
    const f = film(page(Z));
    source.junk = true;
    const job = await f.render();
    assert.match(job.standIns.join(), /Zzfv Test 400 could not be fetched/);
    assert.equal(existsSync(join(f.at, KEPT_FONTS, "zzfv-test")), false);
    source.junk = false;
    f.redraw();
    assert.deepEqual((await f.render()).standIns, []);
  });

  test("reads nothing of a film's files: only what the page loads counts", {
    timeout: 60_000,
  }, async () => {
    const link = "https://fonts.googleapis.com/css2?family=Zzfv+Test";
    const f = film(
      page("sans-serif", { head: `<!-- <link href="${link}" rel="stylesheet"> -->` }),
      {
        "unused.js": `const css = "url(${link})", up = "url(../../fonts/x.woff2)";`,
        "fonts/note.json": JSON.stringify({ source: link }),
        // Both held the reading of pages for seconds.
        "long.txt.js": `// ${"../".repeat(5000)}\n// ${"font: ".repeat(40_000)}`,
      },
    );
    const job = await f.render();
    assert.equal(job.status, "done", job.reason);
    assert.deepEqual(job.standIns, []);
  });

  test("names a font a page takes from another web host", { timeout: 120_000 }, async () => {
    const face = `@font-face { font-family: Far; src: url(${here()}/far.woff2); }`;
    const script_ = script(
      `const f=new FontFace("Far","url(${here()}/far.woff2)");document.fonts.add(f);f.load()`,
    );
    for (const html of [page("Far, serif", { css: face }), page("Far, serif", { body: script_ })]) {
      const job = await film(html).render();
      assert.equal(job.status, "done", job.reason);
      assert.match(job.standIns.join("\n"), /loads a font from 127\.0\.0\.1/);
    }
  });

  test("asks the page where the CLI runs in Bun", { timeout: 120_000 }, async () => {
    const f = film(page("serif"));
    const cliOf = (v: string) => ["bunx", "--bun", `hyperframes@${v}`];
    const job = await f.render({ cli: cliOf, askPage: true });
    assert.equal(job.status, "done", job.reason);
  });
});

test("the CLI's own process tells the server the address as the renderer wrote it", async () => {
  // The renderer's cache is keyed by that string, and `new URL` would spell an apostrophe anew.
  const asked: unknown[] = [];
  const server = createServer((request, response) => {
    asked.push(request.headers["x-framevise-url"]);
    response.end();
  });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  const address = "https://fonts.googleapis.com/css2?family=Zz&text=it's(1)";
  try {
    await promisify(execFile)(
      "node",
      [
        `--import=data:text/javascript,${encodeURIComponent(FONT_PRELOAD)}`,
        "-e",
        `fetch(${JSON.stringify(address)})`,
      ],
      {
        env: {
          ...process.env,
          FRAMEVISE_FONT_PROXY: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        },
        timeout: runMs(),
      },
    );
  } finally {
    server.close();
  }
  assert.deepEqual(asked, [address]);
});
