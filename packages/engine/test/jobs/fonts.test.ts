/**
 * A film's web fonts: fetched once, kept with it, and never drawn from anything else. The server is
 * tried by itself first; then the real CLI renders, with the source played by a server on this Mac:
 * run it at each HyperFrames upgrade. That part is skipped when bunx cannot reach the CLI.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import {
  FONT_PRELOAD,
  type FontFetch,
  fontServer,
  hasWhole,
  KEPT_FONTS,
  MOST_FILES,
  type Pages,
  readPages,
  recordDrawn,
  replacedSince,
} from "../../src/jobs/fonts.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  HYPERFRAMES_KIND,
  hyperframesRunner,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { IDLE, SPAWNS } from "./helpers.ts";

const spawn = SPAWNS[0]?.spawn as Spawn;
const VERSION = DEFAULT_HYPERFRAMES_VERSION;
const reachable = await promisify(execFile)("bunx", [`hyperframes@${VERSION}`, "--version"], {
  timeout: 60_000,
}).then(
  () => true,
  () => false,
);

const page = (style: string, family: string) => `<!doctype html>
<html lang="en">
  <head><style>${style}</style></head>
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-start="0" data-duration="0.1" data-width="64"
      data-height="36" style="position: absolute; inset: 0; background: #123456; color: #fff;
      font-family: '${family}'">Ag</div>
  </body>
</html>
`;

describe("a web font, with the real CLI", {
  skip: reachable ? false : `bunx cannot reach hyperframes@${VERSION} (offline?)`,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-fonts-"));
  /** What the server answers for the stylesheet and the font file, and what it was asked. */
  const answers = { css: 200, file: 200 };
  const font = Buffer.alloc(48);
  font.writeUInt32BE(0x774f4632, 0);
  font.writeUInt32BE(48, 8);
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const url = request.url ?? "";
    asked.push(url);
    const css = url.startsWith("/fonts.googleapis.com/");
    const status = css ? answers.css : answers.file;
    response.statusCode = status;
    response.end(
      status !== 200
        ? "no"
        : css
          ? "@font-face { font-style: normal; font-weight: 400; " +
            "src: url(https://fonts.gstatic.com/s/zzfvtest/v1/a.woff2) format('woff2'); }"
          : font,
    );
  });
  const kept = { ...process.env };
  const fontFetch = (url: string) => {
    const to = new URL(url);
    const port = (server.address() as AddressInfo).port;
    return fetch(`http://127.0.0.1:${port}/${to.hostname}${to.pathname}${to.search}`);
  };

  before(async () => {
    await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  });
  after(async () => {
    for (const name of ["HYPERFRAMES_FONT_CACHE_DIR"]) {
      if (kept[name] === undefined) delete process.env[name];
      else process.env[name] = kept[name];
    }
    server.closeAllConnections();
    await new Promise((go) => server.close(go));
    rmSync(dir, { recursive: true, force: true });
  });

  let films = 0;
  /** A project of one page; a new font cache, so nothing is known from before. */
  function film(html: string) {
    const at = join(dir, `film-${++films}`);
    mkdirSync(join(at, "project", "fonts"), { recursive: true });
    writeFileSync(join(at, "project", "index.html"), html);
    process.env.HYPERFRAMES_FONT_CACHE_DIR = join(at, "cache");
    const frames = join(at, "16x9.noindex");
    const render = async () => {
      const { path, cleanup } = tempJournal();
      const journal = openJournal(path);
      const scheduler = createScheduler({
        journal,
        runners: [hyperframesRunner({ fontFetch })],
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
          to: 3,
          frames,
          film: at,
        };
        return (await scheduler.submit({ film: "fonts", kind: HYPERFRAMES_KIND, input }).done).job;
      } finally {
        await scheduler.close();
        journal.close();
        cleanup();
      }
    };
    const drawn = () =>
      existsSync(frames) ? readdirSync(frames).filter((f) => f.endsWith(".png")).length : 0;
    return { at, render, drawn };
  }

  test("keeps the family with the film, and draws from it with no network", {
    timeout: 120_000,
  }, async () => {
    const f = film(page("", "Zzfv Test"));
    asked.length = 0;
    const first = await f.render();
    assert.equal(first.status, "done", first.reason);
    assert.equal(f.drawn(), 3);
    assert.ok(asked.length > 0 && asked.every((url) => !url.includes("text=")), asked.join());
    assert.ok(existsSync(join(f.at, KEPT_FONTS, "zzfv-test", "whole.css")));
    rmSync(join(f.at, "16x9.noindex"), { recursive: true });
    asked.length = 0;
    const again = await f.render();
    assert.equal(again.status, "done", again.reason);
    assert.deepEqual(asked, []);
  });

  test("refuses a first family nothing has, and keeps no frame", {
    timeout: 120_000,
  }, async () => {
    answers.css = 400;
    try {
      const f = film(page("", "Zzfv Nowhere").replace("font-family: ", "font-family:"));
      const job = await f.render();
      assert.equal(job.status, "failed");
      assert.match(job.reason ?? "", /no font Zzfv Nowhere/);
      assert.equal(f.drawn(), 0);
    } finally {
      answers.css = 200;
    }
  });

  test("asks nothing of the web for a font in the film's folder", {
    timeout: 120_000,
  }, async () => {
    const face = '@font-face { font-family: "Own"; src: url("fonts/own.woff2"); }';
    const f = film(page(face, "Own"));
    writeFileSync(join(f.at, "project", "fonts", "own.woff2"), "not really a font");
    asked.length = 0;
    const job = await f.render();
    assert.equal(job.status, "done", job.reason);
    assert.deepEqual(asked, []);
  });
});

const woff2 = (fill = 0) => {
  const bytes = Buffer.alloc(64, fill);
  bytes.writeUInt32BE(0x774f4632, 0);
  bytes.writeUInt32BE(64, 8);
  return bytes;
};
const face = (file: string, weight = 400, host = "fonts.gstatic.com") =>
  `@font-face { font-style: normal; font-weight: ${weight}; ` +
  `src: url(https://${host}/s/zz/${file}.woff2) format('woff2'); }`;
const hash = (kind: string, text: string) => createHash(kind).update(text).digest("hex");
const CSS = "fonts.googleapis.com/css2?family=";

describe("the fonts kept with a film", () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-kept-"));
  const before = process.env.HYPERFRAMES_FONT_CACHE_DIR;
  after(() => {
    if (before === undefined) delete process.env.HYPERFRAMES_FONT_CACHE_DIR;
    else process.env.HYPERFRAMES_FONT_CACHE_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  });
  let films = 0;
  function made() {
    const at = join(dir, `film-${++films}`);
    const cache = join(dir, `cache-${films}`);
    mkdirSync(join(at, ".fv/frames/b1"), { recursive: true });
    process.env.HYPERFRAMES_FONT_CACHE_DIR = cache;
    return { at, cache };
  }
  const asked: string[] = [];
  /** A source that has every family: one file for the letters asked, or `whole`. */
  const source =
    (files = 1) =>
    async (url: string) => {
      asked.push(url);
      const { hostname, searchParams } = new URL(url);
      if (hostname === "fonts.gstatic.com") return new Response(woff2(1));
      const text = searchParams.get("text");
      const names = text ? [text] : Array.from({ length: files }, (_, i) => `whole${i}`);
      return new Response(names.map((n) => face(n)).join("\n"));
    };
  const offline = async (): Promise<Response> => {
    throw new TypeError("fetch failed");
  };
  const plain: Pages = { first: new Set(), weights: [400], letters: false };

  /** Asks as the CLI does: the stylesheet, then each file it names. */
  async function drawn(at: string, query: string, fetcher: FontFetch, pages = plain) {
    const server = await fontServer(at, pages, fetcher);
    try {
      const ask = (path: string) => fetch(`${server.address}/${path}`);
      const css = await ask(`${CSS}${query}`);
      const body = await css.text();
      const fonts: Buffer[] = [];
      for (const [, url] of body.matchAll(/url\(https:\/\/([^)]*)\)/g)) {
        const font = await ask(url as string);
        if (font.ok) fonts.push(Buffer.from(await font.arrayBuffer()));
      }
      return { status: css.status, body, fonts, use: server.use() };
    } finally {
      server.close();
    }
  }

  test("fetches a family whole, once, and notes where it came from", async () => {
    const { at } = made();
    asked.length = 0;
    await drawn(at, "Zz+Test:wght@400&text=A", source(2));
    assert.ok(!asked.join().includes("text="), asked.join());
    const note = readFileSync(join(at, KEPT_FONTS, "zz-test/from.txt"), "utf8");
    assert.match(note, /Zz Test, weight 400, https:\/\/fonts\.gstatic\.com\/.*, fetched on \d{4}-/);
    const later = await drawn(at, "Zz+Test:wght@400&text=AB", offline);
    assert.equal(later.fonts.length, 2);
    assert.deepEqual(later.use.standIns, []);
  });

  test("copies the renderer's cache as it is, until a new letter gets the family whole", async () => {
    const { at, cache } = made();
    const query = "Zz+Test&text=A";
    const name = hash("sha256", `https://${CSS}${query}`);
    mkdirSync(join(cache, "_css"), { recursive: true });
    writeFileSync(
      join(cache, "_css", `${name}.json`),
      JSON.stringify({ status: 200, body: face("A") }),
    );
    mkdirSync(join(cache, "zz-test"), { recursive: true });
    const file = hash("sha1", "https://fonts.gstatic.com/s/zz/A.woff2").slice(0, 12);
    writeFileSync(join(cache, "zz-test", `${file}.woff2`), woff2(7));
    const first = await drawn(at, query, offline);
    assert.equal(first.body, face("A"));
    assert.deepEqual(first.fonts, [woff2(7)]);
    assert.deepEqual(first.use, { letters: ["Zz Test"], standIns: [], unknown: [] });
    recordDrawn(at, "b1", "16x9", first.use);
    assert.equal(replacedSince(at, "b1", "16x9"), false);
    await drawn(at, "Zz+Test&text=AB", source());
    assert.equal(replacedSince(at, "b1", "16x9"), true);
    const again = await drawn(at, query, offline);
    assert.equal(again.body, face("whole0"), "the whole family is used for all of the film");
  });

  test("keeps a very large family letter by letter", async () => {
    const { at } = made();
    const got = await drawn(at, "Zz+Test&text=A", source(MOST_FILES + 1));
    assert.equal(got.body, face("A"));
    assert.equal(hasWhole(at, "Zz Test"), false);
    const offlineNew = await drawn(at, "Zz+Test&text=AB", offline);
    assert.match(offlineNew.use.standIns[0] ?? "", /Zz Test 400 could not be fetched/);
  });

  test("never uses what is not a font, a link, or a stylesheet naming another host", async () => {
    const { at } = made();
    await drawn(at, "Zz+Test&text=A", source());
    const kept = join(at, KEPT_FONTS, "zz-test");
    const file = readdirSync(kept).find((n) => n.endsWith(".woff2")) as string;
    writeFileSync(join(kept, file), "not a font");
    assert.deepEqual((await drawn(at, "Zz+Test&text=A", offline)).fonts, []);
    rmSync(join(kept, file));
    writeFileSync(join(dir, "outside.woff2"), woff2(9));
    symlinkSync(join(dir, "outside.woff2"), join(kept, file));
    assert.deepEqual((await drawn(at, "Zz+Test&text=A", offline)).fonts, []);
    writeFileSync(join(kept, "whole.css"), face("x", 400, "example.com"));
    assert.equal((await drawn(at, "Zz+Test&text=A", offline)).status, 503);
  });

  test("names a stand-in only where the renderer lacks the weight asked", async () => {
    const { at } = made();
    assert.deepEqual((await drawn(at, "Inter&text=A", offline)).use.standIns, []);
    const heavy = { ...plain, weights: [400, 500] };
    const got = await drawn(at, "Inter&text=A", offline, heavy);
    assert.match(got.use.standIns[0] ?? "", /because Inter 500 could not be fetched/);
    const cut = async (url: string) =>
      url.includes("googleapis") ? new Response(face("c")) : new Response(woff2().subarray(0, 50));
    const half = await drawn(at, "Zz+Cut&text=A", cut);
    assert.deepEqual(half.fonts, []);
    assert.equal(half.use.standIns.length, 1);
  });

  test("tells a first family nothing has, and passes over a later one", async () => {
    const { at } = made();
    const none = async () => new Response("no", { status: 400 });
    const pages = { ...plain, first: new Set(["zzfv nowhere"]) };
    assert.deepEqual((await drawn(at, "Zzfv+Nowhere", none, pages)).use.unknown, ["Zzfv Nowhere"]);
    assert.deepEqual((await drawn(at, "Zzfv+Later", none, pages)).use.unknown, []);
  });

  test("refuses, by file and line, a font by web address or outside the page's folder", () => {
    const project = join(made().at, "beats/b1");
    mkdirSync(project, { recursive: true });
    const refused = (text: string, message: RegExp) => {
      writeFileSync(join(project, "a.css"), `body {}\n${text}`);
      assert.throws(() => readPages(project), message);
    };
    refused('@import url("https://fonts.googleapis.com/css2?family=Lora");', /a\.css line 2 names/);
    refused("@font-face { src: url(https://example.com/a.woff2) }", /web address/);
    refused(
      'src: url("../../fonts/own.woff2")',
      /a\.css line 2 names \.\.\/\.\.\/fonts\/own\.woff2/,
    );
    writeFileSync(join(project, "a.css"), "p { font-family: 'Lora', serif; font-weight: 600 }");
    const pages = readPages(project);
    assert.deepEqual([...pages.first], ["lora"]);
    assert.deepEqual(pages.weights, [400, 600]);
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
        timeout: 20_000,
      },
    );
  } finally {
    server.close();
  }
  assert.deepEqual(asked, [address]);
});
