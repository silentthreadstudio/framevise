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
  hyperframesRunner,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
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
  const source = { off: false };
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "", "http://localhost");
    asked.push(url.href);
    response.setHeader("access-control-allow-origin", "*");
    if (url.pathname === "/far.woff2") return response.end(font);
    if (!url.pathname.startsWith("/fonts.googleapis.com/")) return response.end(font);
    const family = url.searchParams.get("family")?.split(":")[0] ?? "";
    if (family.includes("Nowhere")) response.statusCode = 400;
    return response.end(
      "@font-face { font-family: '" +
        family +
        "'; font-style: normal; font-weight: 400; " +
        "src: url(https://fonts.gstatic.com/s/zzfv/v1/a.woff2) format('woff2'); }",
    );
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
    source.off = false;
    asked.length = 0;
    const frames = join(at, "16x9.noindex");
    const render = async (options: HyperframesOptions = {}, kept = true) => {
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
          to: 3,
          frames,
          ...(kept && { film: at }),
        };
        return (await scheduler.submit({ film: "fonts", kind: HYPERFRAMES_KIND, input }).done).job;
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
        timeout: 20_000,
      },
    );
  } finally {
    server.close();
  }
  assert.deepEqual(asked, [address]);
});
