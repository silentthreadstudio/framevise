/**
 * A font the CLI could not download fails the render, so a frame with the fallback font is never
 * kept. The real CLI renders here, with its font requests answered by a server on this Mac: run it
 * at each HyperFrames upgrade, since the engine hears of a failed download from the CLI's own
 * process. Skipped when bunx cannot reach the CLI (offline).
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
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

/** Every request of the CLI's process for another host goes to the server on this Mac instead. */
const redirect = (port: number) => `
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(String(input?.url ?? input));
  if (url.protocol === "data:" || url.hostname === "127.0.0.1") return real(input, init);
  return real("http://127.0.0.1:${port}/" + url.hostname + url.pathname + url.search, init);
};
`;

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

describe("a web font the render cannot download", {
  skip: reachable ? false : `bunx cannot reach hyperframes@${VERSION} (offline?)`,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-fonts-"));
  /** What the server answers for the stylesheet and the font file, and what it was asked. */
  const answers = { css: 200, file: 200 };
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
          : "not really a font",
    );
  });
  const kept = { ...process.env };

  before(async () => {
    await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
    const hook = join(dir, "redirect.mjs");
    writeFileSync(hook, redirect((server.address() as AddressInfo).port));
    process.env.NODE_OPTIONS = `--import ${hook}`;
  });
  after(async () => {
    for (const name of ["NODE_OPTIONS", "HYPERFRAMES_FONT_CACHE_DIR"]) {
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
        runners: [hyperframesRunner()],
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

  const fails = (which: "css" | "file") =>
    test(`fails the render when its ${which} fails, keeps nothing and draws once it works`, {
      timeout: 120_000,
    }, async () => {
      answers[which] = 503;
      const f = film(page("", "Zzfv Test"));
      try {
        const failed = await f.render();
        assert.equal(failed.status, "failed", failed.reason);
        assert.match(failed.reason ?? "", /could not download the font zzfv ?test/i);
        assert.match(failed.reason ?? "", /put the font file in the film's fonts\//);
        assert.equal(f.drawn(), 0);
      } finally {
        answers[which] = 200;
      }
      const again = await f.render();
      assert.equal(again.status, "done", again.reason);
      assert.equal(f.drawn(), 3);
    });
  fails("css");
  fails("file");

  test("renders a family the service does not have, as it did", { timeout: 120_000 }, async () => {
    answers.css = 400;
    try {
      const f = film(page("", "Zzfv Nowhere"));
      const job = await f.render();
      assert.equal(job.status, "done", job.reason);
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
