/**
 * The worker run as its own program against a real browser. Without the browser these are skipped,
 * and each says how to install it.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, test } from "node:test";
import { chromium } from "playwright-core";
import type { Tape } from "../../../packages/spec/src/workers/capture.ts";
import type { CaptureResult } from "../../../packages/spec/src/workers/workers.ts";
import { INSTALL_HINT } from "../src/capture.ts";
import { tree } from "../src/measure.ts";

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");
const DEBOUNCE = join(import.meta.dirname, "fixtures", "debounce");

const skip = await chromium.launch().then(
  (browser) => browser.close().then(() => false as const),
  (error) => {
    if (String(error).includes("Executable doesn't exist")) return INSTALL_HINT;
    throw error;
  },
);

const scratch = mkdtempSync(join(tmpdir(), "capture-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const tape = json(join(DEBOUNCE, "tape.json")) as Tape;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Resolves once every pid has gone, or with those still there after 10 s. */
async function survivors(pids: number[]): Promise<number[]> {
  const until = Date.now() + 10_000;
  let left = pids.filter(alive);
  while (left.length > 0 && Date.now() < until) {
    await new Promise((done) => setTimeout(done, 50));
    left = left.filter(alive);
  }
  return left;
}

const started = (worker: ChildProcess) =>
  tree(execFileSync("ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8" }), worker.pid ?? 0)
    .map((p) => p.pid)
    .filter((pid) => pid !== worker.pid && alive(pid));

interface Run {
  code: number | null;
  result: CaptureResult | undefined;
  /** The processes the worker had running at its first step. */
  children: number[];
}

let runs = 0;
async function work(app: string, take: unknown, onFirstStep?: (w: ChildProcess) => void) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const job = { id: `job-${runs}`, task: "capture", input: { tape: take, app, outDir: "out" } };
  writeFileSync(join(dir, "job.json"), JSON.stringify(job));
  const out = join(dir, "result.json");
  const worker = spawn(process.execPath, [MAIN, "--in", join(dir, "job.json"), "--out", out], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let children: number[] = [];
  createInterface({ input: worker.stdout }).once("line", () => {
    children = started(worker);
    onFirstStep?.(worker);
  });
  const code = await new Promise<number | null>((done) => worker.on("close", done));
  let result: CaptureResult | undefined;
  try {
    result = json(out);
  } catch {
    result = undefined;
  }
  return { code, result, children, dir } satisfies Run & { dir: string };
}

/** A page of its own, with a tape of the given steps over it. */
function page(name: string, script: string, steps: unknown[], more: object = {}) {
  const app = join(scratch, name);
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "index.html"), `<input id="q"><script src="main.js"></script>`);
  writeFileSync(join(app, "main.js"), script);
  const small = {
    ...tape,
    scale: 1,
    editor: { ...tape.editor, file: "main.js" },
    steps: [{ do: "hold", ms: 40 }, ...steps],
    ...more,
  };
  return { app, small };
}

const failure = (run: Run) => {
  assert.equal(run.code, 1);
  assert.equal(run.result?.ok, false);
  return run.result?.ok === false ? run.result.error : "";
};

describe("the debounce tape", { skip }, () => {
  test("records 6 requests, then 1 after the fix, the same way twice", async () => {
    const small = { ...tape, scale: 1 };
    const first = await work(join(DEBOUNCE, "app"), small);
    const second = await work(join(DEBOUNCE, "app"), small);
    assert.equal(first.code, 0, JSON.stringify(first.result));
    assert.equal(second.code, 0, JSON.stringify(second.result));
    assert.ok(first.result?.ok && second.result?.ok);
    const { output } = first.result;

    const events = json(output.events) as { id: string; kind: string; url?: string }[];
    const save = events.findIndex((e) => e.kind === "save");
    const urls = (from: typeof events) =>
      from.filter((e) => e.kind === "request").map((e) => e.url);
    assert.deepEqual(
      urls(events.slice(0, save)),
      ["u", "un", "uni", "unit", "unite", "united"].map((q) => `/find?q=${q}`),
    );
    assert.deepEqual(urls(events.slice(save)), ["/find?q=united"]);
    assert.equal(new Set(events.map((e) => e.id)).size, events.length);

    assert.deepEqual(
      readFileSync(output.saved ?? ""),
      readFileSync(join(DEBOUNCE, "search.after.js")),
    );
    // The film's own folder is never written to.
    assert.match(readFileSync(join(DEBOUNCE, "app", "search.js"), "utf8"), /box\.oninput = \(\)/);

    const [a, b] = [json(output.meta), json(second.result.output.meta)];
    assert.deepEqual(b.hashes, a.hashes);
    assert.equal(json(output.framesLog).length, output.frameCount);
    assert.ok(a.capHeightPx >= 40, `capitals are ${a.capHeightPx} px`);
    assert.deepEqual(a.pageErrors, []);
    for (const key of ["plateBytes", "msPerFrame", "peakRssMb"])
      assert.ok(a.measured[key] > 0, key);

    assert.ok(first.children.length > 0, "the browser ran");
    assert.deepEqual(await survivors(first.children), []);
  });
});

describe("a take that cannot go on", { skip }, () => {
  test("a request elsewhere is blocked and named", async () => {
    const { app, small } = page("out", `fetch("https://example.com/x").catch(() => {});`, []);
    const run = await work(app, small);
    assert.match(failure(run), /^load: blocked a request to https:\/\/example\.com\/x$/);
  });

  test("a socket elsewhere is blocked and named", async () => {
    const script = `onkeydown = () => new WebSocket("ws://example.com/s");`;
    const { app, small } = page("socket", script, [
      { do: "move", to: { page: "#q" } },
      { do: "click" },
      { do: "type", text: "a" },
      { do: "hold", ms: 100 },
    ]);
    const error = failure(await work(app, small));
    assert.match(error, /^step \d \(\w+\): blocked a request to ws:\/\/example\.com\/s$/);
  });

  test("a missing element fails the step that asked for it", async () => {
    const { app, small } = page("missing", "", [{ do: "move", to: { page: "#gone" } }]);
    const run = await work(app, small);
    assert.equal(failure(run), `step 2 (move): no element matches "#gone" in the page`);
    assert.deepEqual(await survivors(run.children), []);
  });

  test("a line the editor does not have fails its step", async () => {
    const { app, small } = page("line", "", [
      { do: "mark", name: "m", target: { editor: { line: 9 } } },
    ]);
    const run = await work(app, small);
    assert.match(failure(run), /^step 2 \(mark\): the editor has no line 9, only 1$/);
  });

  test("an unknown step fails before anything starts", async () => {
    const { app, small } = page("unknown", "", [{ do: "swipe" }]);
    const run = await work(app, small);
    assert.equal(failure(run), "step 2 (swipe): there is no such step");
  });

  test("a step past its time limit fails by name", async () => {
    const script = "document.querySelector('#q').onclick = () => { for (;;); };";
    const { app, small } = page(
      "stuck",
      script,
      [{ do: "move", to: { page: "#q" } }, { do: "click" }],
      { limitMs: 8000 },
    );
    const run = await work(app, small);
    assert.equal(failure(run), "step 3 (click): ran past its limit of 8000 ms");
    assert.deepEqual(await survivors(run.children), []);
  });

  test("capitals too small for a phone are refused", async () => {
    const { app, small } = page("small", "", []);
    const run = await work(app, { ...small, editor: { file: "main.js", fontSize: 20 } });
    assert.match(failure(run), /^load: editor\.fontSize: capitals are [\d.]+ px/);
  });

  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    test(`${signal} leaves no browser running`, async () => {
      const { app, small } = page(signal, "", [{ do: "hold", ms: 60_000 }]);
      const run = await work(app, small, (worker) => process.kill(worker.pid ?? 0, signal));
      assert.ok(run.children.length > 0, "the browser ran");
      assert.deepEqual(await survivors(run.children), []);
      if (signal === "SIGTERM") assert.match(failure(run), /the take was stopped/);
      else assert.equal(run.result, undefined);
    });
  }
});
