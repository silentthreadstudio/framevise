/**
 * The server a render's CLI asks for fonts, and the film's copy of them: fetched once, kept with
 * the film, and read back only where it is whole and a font. `fonts-cli.test.ts` holds it to the
 * real CLI.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { drawnWith, FONT_RECORD, recordDrawn, replacedSince } from "../../src/jobs/fonts/record.ts";
import {
  type FontFetch,
  fontServer,
  hasWhole,
  KEPT_FONTS,
  MOST_FILES,
} from "../../src/jobs/fonts/serve.ts";
import { hyperframesRunner } from "../../src/jobs/hyperframes.ts";
import { waitMs } from "../helpers/spawning.ts";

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
  /** Asks as the CLI does: the stylesheet, then each file it names. */
  async function drawn(at: string, query: string, fetcher: FontFetch) {
    const server = await fontServer(at, fetcher);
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
    assert.deepEqual(later.use.failed, []);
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
    assert.deepEqual(first.use, {
      letters: ["Zz Test"],
      served: ["Zz Test"],
      failed: [],
      whole: [],
    });
    const frames = join(at, ".fv/frames/b1");
    recordDrawn(frames, { letters: first.use.letters, standIns: [], notes: [] });
    assert.deepEqual(replacedSince(at, frames), []);
    await drawn(at, "Zz+Test&text=AB", source());
    assert.deepEqual(replacedSince(at, frames), ["Zz Test"]);
    const again = await drawn(at, query, offline);
    assert.equal(again.body, face("whole0"), "the whole family is used for all of the film");
  });

  test("keeps a very large family letter by letter", async () => {
    const { at } = made();
    const got = await drawn(at, "Zz+Test&text=A", source(MOST_FILES + 1));
    assert.equal(got.body, face("A"));
    assert.equal(hasWhole(at, "Zz Test"), false);
    const offlineNew = await drawn(at, "Zz+Test&text=AB", offline);
    assert.deepEqual(offlineNew.use.failed, ["Zz Test"]);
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
    assert.equal((await drawn(at, "Zz+Test&text=A", offline)).status, 400);
  });

  test("answers 400 to what it cannot give, and says which families failed", async () => {
    const { at } = made();
    const none = async () => new Response("no", { status: 400 });
    const unknown = await drawn(at, "Zzfv+Nowhere", none);
    assert.deepEqual([unknown.status, unknown.use.failed], [400, []]);
    for (const status of [403, 500]) {
      const got = await drawn(at, "Zzfv+Test", async () => new Response("no", { status }));
      assert.deepEqual([got.status, got.use.failed], [400, ["Zzfv Test"]]);
    }
    const cut = async (url: string) =>
      url.includes("googleapis") ? new Response(face("c")) : new Response(woff2().subarray(0, 50));
    const half = await drawn(at, "Zz+Cut&text=A", cut);
    assert.deepEqual([half.fonts, half.use.failed, half.use.served], [[], ["Zz Cut"], []]);
  });

  test("fetches from the two font hosts only, whatever the request says it wrote", async () => {
    const { at } = made();
    asked.length = 0;
    const server = await fontServer(at, source());
    try {
      await fetch(`${server.address}/${CSS}Zz+Test`, {
        headers: { "x-framevise-url": "https://example.com/css2?family=Zz+Test" },
      });
    } finally {
      server.close();
    }
    assert.deepEqual(
      asked.map((url) => new URL(url).host),
      ["fonts.googleapis.com"],
    );
  });

  // Without the job's secret any process of this Mac, or a page that found the port, may ask.
  test("answers a malformed request, with the secret or without, and lives", async () => {
    const { at } = made();
    const server = await fontServer(at, source());
    const { port, pathname } = new URL(server.address);
    /** The status line of a request written by hand, as `fetch` would not send it. */
    const raw = (path: string, head = "") =>
      new Promise<string>((go) => {
        const socket = connect(Number(port), "127.0.0.1", () =>
          socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n${head}Connection: close\r\n\r\n`),
        );
        let got = "";
        socket.on("data", (part) => {
          got += part;
        });
        socket.on("error", () => {});
        socket.on("close", () => go(got.split("\r\n")[0] ?? ""));
        socket.setTimeout(waitMs(), () => socket.destroy());
      });
    try {
      for (const path of ["//", "/x/[", "/nope/[", "/", "*", "http://[/", "/x/a%zz"]) {
        assert.match(await raw(path), /^HTTP\/1\.1 (400|404)/, path);
      }
      for (const path of ["/", "//", "/[", "/[/css2", "/%"]) {
        assert.match(await raw(`${pathname}${path}`), /^HTTP\/1\.1 (400|404)/, path);
      }
      const css = `${pathname}/${CSS}Zz+Test`;
      assert.match(await raw(css, "x-framevise-url: http://[\r\n"), /^HTTP\/1\.1 200/);
      assert.match(await raw(css), /^HTTP\/1\.1 200/);
    } finally {
      server.close();
    }
  });

  test("drops the film's copy of a family, so it is fetched again", async () => {
    const { at } = made();
    await drawn(at, "Zz+Test&text=A", source());
    const server = await fontServer(at, offline);
    server.drop("Zz Test");
    server.close();
    assert.equal(hasWhole(at, "Zz Test"), false);
  });

  test("reads no record it did not write", () => {
    const { at } = made();
    const frames = join(at, ".fv/frames/b1");
    for (const forged of ['{"letters":5}', '{"letters":[null],"standIns":{}}', "[null]", "no"]) {
      writeFileSync(join(frames, FONT_RECORD), forged);
      assert.deepEqual(drawnWith(frames), { letters: [], standIns: [], notes: [] }, forged);
    }
  });
});

test("a render whose font server cannot listen fails with a sentence and leaves nothing", async () => {
  const at = mkdtempSync(join(tmpdir(), "fv-listen-"));
  mkdirSync(join(at, "p"));
  writeFileSync(join(at, "p/index.html"), "x");
  const own = Object.getOwnPropertyDescriptor(Server.prototype, "listen");
  Server.prototype.listen = function (this: Server) {
    process.nextTick(() => this.emit("error", new Error("listen EMFILE: too many open files")));
    return this;
  };
  const caches = () =>
    readdirSync(tmpdir()).filter((n) => n.startsWith(`framevise-extract-${process.pid}-`));
  const before = caches();
  try {
    const runner = hyperframesRunner({ cli: () => ["true"], freeDiskGb: () => 100 });
    const input = {
      project: join(at, "p"),
      runners: { hyperframes: "0.10.52" },
      fps: 25,
      from: 0,
      to: 1,
      frames: join(at, "frames.noindex"),
      film: at,
    };
    const context = {
      exec: async () => ({ code: 0, signal: null, stderr: "" }),
      progress() {},
      signal: new AbortController().signal,
    };
    await assert.rejects(
      runner.run(input, context as unknown as Parameters<typeof runner.run>[1]),
      /could not open the port this render gets its fonts from \(listen EMFILE/,
    );
    assert.deepEqual(caches(), before);
  } finally {
    if (own) Object.defineProperty(Server.prototype, "listen", own);
    else delete (Server.prototype as { listen?: unknown }).listen;
    rmSync(at, { recursive: true, force: true });
  }
});
