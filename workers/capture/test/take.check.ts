/**
 * The worker run as its own program against a real browser. Without the browser these are skipped,
 * and each says how to install it.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, test } from "node:test";
import { chromium } from "playwright-core";
import type { Tape } from "../../../packages/spec/src/workers/capture.ts";
import type { CaptureResult } from "../../../packages/spec/src/workers/workers.ts";
import { INSTALL_HINT } from "../src/capture.ts";
import { openEditor } from "../src/editor.ts";
import { openGate } from "../src/gate.ts";
import { tree } from "../src/measure.ts";
import { ORIGIN, serve } from "../src/site.ts";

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

/**
 * For a take that must run out after its page has loaded. The load has the same limit, and on a
 * busy machine it can take longer than 8 s.
 */
const runsOutMs = 20_000;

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

interface Options {
  /** Called at each progress line, with its message. */
  onStep?: (message: string, worker: ChildProcess) => void;
  outDir?: string;
  /** A result.json left over from an earlier run. */
  stale?: string;
}

let runs = 0;
async function work(app: string, take: unknown, options: Options = {}) {
  const dir = join(scratch, `run-${++runs}`);
  mkdirSync(dir);
  const input = { tape: take, app, outDir: options.outDir ?? "out" };
  writeFileSync(
    join(dir, "job.json"),
    JSON.stringify({ id: `job-${runs}`, task: "capture", input }),
  );
  const out = join(dir, "result.json");
  if (options.stale) writeFileSync(out, options.stale);
  const worker = spawn(process.execPath, [MAIN, "--in", join(dir, "job.json"), "--out", out], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let children: number[] = [];
  createInterface({ input: worker.stdout }).on("line", (line) => {
    if (children.length === 0) children = started(worker);
    options.onStep?.((JSON.parse(line) as { message: string }).message, worker);
  });
  // A worker that outlives every limit is a failure of its own, not a hung test run.
  const hung = setTimeout(() => worker.kill("SIGKILL"), 90_000);
  const code = await new Promise<number | null>((done) => worker.on("close", done));
  clearTimeout(hung);
  let result: CaptureResult | undefined;
  try {
    result = json(out);
  } catch {
    result = undefined;
  }
  return { code, result, children, dir } satisfies Run & { dir: string };
}

/** A listener on this machine that counts what reaches it: nothing from a take may. */
async function listener() {
  const hits: string[] = [];
  const server = createServer((request, reply) => {
    hits.push(request.url ?? "");
    reply.end("leak");
  });
  server.on("upgrade", (request, socket) => {
    hits.push(request.url ?? "");
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return {
    hits,
    host: `127.0.0.1:${port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const click = [{ do: "move", to: { page: "#q" } }, { do: "click" }, { do: "hold", ms: 300 }];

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
    const logged = events as { id: string; kind: string; request?: string; status?: number }[];
    const ends = logged.filter((e) => e.kind === "end");
    assert.deepEqual(
      ends.map((e) => [e.request, e.status]),
      logged.filter((e) => e.kind === "request").map((e) => [e.id, 200]),
    );

    assert.deepEqual(
      readFileSync(output.saved ?? ""),
      readFileSync(join(DEBOUNCE, "search.after.js")),
    );
    // The film's own folder is never written to.
    assert.match(readFileSync(join(DEBOUNCE, "app", "search.js"), "utf8"), /onType\(run\);/);

    const [a, b] = [json(output.meta), json(second.result.output.meta)];
    assert.deepEqual(b.hashes, a.hashes);
    assert.equal(json(output.framesLog).length, output.frameCount);
    assert.ok(a.capHeightPx >= 40, `capitals are ${a.capHeightPx} px`);
    // The clip leaves a margin: the take is drawn 1000 px wide in a frame 1080 wide.
    assert.ok((a.capHeightPx * 1000) / 1080 >= 40, `capitals are too small inside margins`);
    const frames = json(output.framesLog) as { scroll: { editor: number } }[];
    const line = Math.round(tape.editor.fontSize * 1.4);
    const cut = frames.filter(
      (f, i) => f.scroll.editor === frames[i - 1]?.scroll.editor && f.scroll.editor % line !== 0,
    );
    assert.deepEqual(cut, [], "a held frame cuts a line at the top of the editor");
    assert.deepEqual(a.pageErrors, []);
    for (const key of ["plateBytes", "msPerFrame", "peakRssMb"])
      assert.ok(a.measured[key] > 0, key);

    assert.ok(first.children.length > 0, "the browser ran");
    assert.deepEqual(await survivors(first.children), []);
  });
});

describe("a take that cannot go on", { skip, concurrency: 3 }, () => {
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
      { limitMs: runsOutMs },
    );
    const run = await work(app, small);
    assert.match(
      failure(run),
      /^step 3 \(click\): ran past its limit of 20000 ms: the page at \/ never /,
    );
    assert.doesNotMatch(failure(run), /server\.mjs/);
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
      let sent = false;
      const run = await work(app, small, {
        stale: `{"id":"an earlier job"}`,
        onStep: (_, worker) => {
          if (!sent) process.kill(worker.pid ?? 0, signal);
          sent = true;
        },
      });
      assert.ok(run.children.length > 0, "the browser ran");
      assert.deepEqual(await survivors(run.children), []);
      if (signal === "SIGTERM") assert.match(failure(run), /the take was stopped/);
      else assert.equal(run.result, undefined);
    });
  }
});

describe("requests the routes never see", { skip, concurrency: 3 }, () => {
  const blockedAt = async (name: string, files: Record<string, string>, more: object = {}) => {
    const { app, small } = page(name, files["main.js"] ?? "", click, more);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(app, file), text);
    return failure(await work(app, small));
  };
  const redirect = (to: string) =>
    `export const fetch = () => new Response(null, { status: 302, headers: { location: "${to}" } });`;

  test("a redirect to an outside address is named", async () => {
    const error = await blockedAt("redirect-out", {
      "main.js": `q.onclick = () => fetch("/go").catch(() => {});`,
      "server.mjs": redirect("https://example.com/redirected"),
    });
    assert.match(error, /blocked a request to https:\/\/example\.com\/redirected$/);
  });

  test("an image redirected to this machine is named and gets nowhere", async (t) => {
    const local = await listener();
    t.after(local.close);
    const error = await blockedAt("redirect-image", {
      "main.js": `q.onclick = () => { new Image().src = "/go"; };`,
      "server.mjs": redirect(`http://${local.host}/img`),
    });
    assert.ok(error.endsWith(`blocked a request to http://${local.host}/img`), error);
    assert.deepEqual(local.hits, []);
  });

  for (const [name, start, script, address] of [
    ["a web worker's socket", "Worker", `new WebSocket("ws://HOST/wsock")`, "HOST"],
    [
      "a shared worker's request",
      "SharedWorker",
      `fetch("http://HOST/shared").catch(() => {})`,
      "http://HOST/shared",
    ],
  ] as const) {
    test(`${name} fails the take, named`, async (t) => {
      const local = await listener();
      t.after(local.close);
      const error = await blockedAt(
        start,
        {
          "main.js": `q.onclick = () => new ${start}("w.js");`,
          "w.js": script.replace("HOST", local.host),
        },
        { limitMs: 60_000 },
      );
      assert.match(error, /: blocked a request to /);
      assert.ok(error.includes(address.replace("HOST", local.host)), error);
      assert.deepEqual(local.hits, []);
    });
  }

  test("a redirect inside the worker's own address still arrives", async () => {
    const script = `q.onclick = () => fetch("/go").then((r) => r.text()).then((text) => {
      if (text === "there") document.body.insertAdjacentHTML("beforeend", "<b id=ok>ok</b>");
    });`;
    const { app, small } = page("redirect-own", script, [
      ...click,
      { do: "mark", name: "arrived", target: { page: "#ok" } },
    ]);
    writeFileSync(
      join(app, "server.mjs"),
      `export const fetch = (request) => new URL(request.url).pathname === "/go"
        ? new Response(null, { status: 302, headers: { location: "/there" } })
        : new Response("there");`,
    );
    const run = await work(app, small);
    assert.equal(run.code, 0, JSON.stringify(run.result));
  });
});

/** One request of each way to end, all sent by one click. */
const ENDS = `q.onclick = () => {
  const ask = (url, init) => fetch(url, init).catch(() => {});
  ask("/slow");
  ask("/fast");
  const now = new AbortController();
  ask("/never?now", { signal: now.signal });
  now.abort();
  const later = new AbortController();
  ask("/never?later", { signal: later.signal });
  setTimeout(() => later.abort(), 1);
  ask("/moved");
  ask("/moved?error", { redirect: "error" });
  ask("/moved?manual", { redirect: "manual" });
  const xhr = new XMLHttpRequest();
  xhr.open("GET", "/broken");
  xhr.send();
};`;

const ENDS_SERVER = `export const fetch = async (request) => {
  const { pathname } = new URL(request.url);
  const after = (ms) => new Promise((done) => setTimeout(done, ms));
  if (pathname === "/moved") {
    await after(100);
    return new Response(null, { status: 302, headers: { location: "/fast?moved" } });
  }
  if (pathname === "/slow") await after(600);
  if (pathname === "/never") await after(30_000);
  return new Response("ok", { status: pathname === "/broken" ? 500 : 200 });
};`;

interface Logged {
  id: string;
  kind: string;
  t: number;
  frame: number;
  method?: string;
  url?: string;
  request?: string;
  outcome?: string;
  status?: number;
}

describe("the end of a request", { skip }, () => {
  test("is logged by id, at its frame, the same twice", async () => {
    const { app, small } = page("ends", ENDS, click);
    writeFileSync(join(app, "server.mjs"), ENDS_SERVER);
    const logs: string[] = [];
    for (let take = 0; take < 2; take++) {
      const run = await work(app, small);
      assert.equal(run.code, 0, JSON.stringify(run.result));
      assert.ok(run.result?.ok);
      logs.push(readFileSync(run.result.output.events, "utf8"));
    }
    assert.equal(logs[1], logs[0]);

    const events = JSON.parse(logs[0] ?? "") as Logged[];
    const requests = events.filter((e) => e.kind === "request");
    const ends = events.filter((e) => e.kind === "end");
    const url = (end: Logged) => requests.find((r) => r.id === end.request)?.url ?? "";
    assert.deepEqual(Object.fromEntries(ends.map((e) => [url(e), [e.outcome, e.status]])), {
      "/slow": ["answered", 200],
      "/fast": ["answered", 200],
      "/never?now": ["aborted", undefined],
      "/never?later": ["aborted", undefined],
      "/moved": ["answered", 200],
      "/moved?error": ["failed", undefined],
      "/moved?manual": ["answered", 302],
      "/broken": ["answered", 500],
    });
    assert.equal(ends.length, requests.length, "one end each, a redirect's hops included");
    // One frame shows them all, so how long each answer took does not order them.
    assert.equal(new Set(ends.map((e) => e.frame)).size, 1);
    assert.deepEqual(
      ends.map((e) => e.request),
      requests.map((r) => r.id),
    );

    const frames = events.filter((e) => e.kind === "end").map((e) => [e.t, e.frame] as const);
    for (const [t, frame] of frames) assert.equal(t, Math.round((frame * 1000) / small.fps) / 1000);
    for (const end of ends) {
      const request = requests.find((r) => r.id === end.request) as Logged;
      assert.ok(end.frame >= request.frame && events.indexOf(end) > events.indexOf(request));
    }
  });

  test("to a redirect the browser cannot read is that redirect's answer", async () => {
    const { app, small } = page(
      "badloc",
      `q.onclick = () => fetch("/badloc").catch(() => {});`,
      click,
    );
    writeFileSync(
      join(app, "server.mjs"),
      `export const fetch = () =>
        new Response(null, { status: 302, headers: { location: "http://[bad" } });`,
    );
    const run = await work(app, small);
    assert.equal(run.code, 0, JSON.stringify(run.result));
    assert.ok(run.result?.ok);
    const events = json(run.result.output.events) as Logged[];
    assert.deepEqual(
      events.filter((e) => e.kind === "end").map((e) => [e.request, e.outcome, e.status]),
      [["request-1", "answered", 302]],
    );
  });
});

/**
 * A frame's requests, and the ends it shows, are listed by method, address, outcome and status, and
 * numbered as listed.
 */
function assertListed(events: Logged[]): void {
  const requests = events.filter((e) => e.kind === "request");
  const ends = events.filter((e) => e.kind === "end");
  const endOf = new Map(ends.map((e) => [e.request, e]));
  const byId = new Map(requests.map((r) => [r.id, r]));
  const key = (request: Logged, end: Logged) =>
    [request.method, request.url, end.outcome, end.status ?? 0].join("\n");
  for (const [kind, listed] of [
    ["request", requests.map((r) => [r, key(r, endOf.get(r.id) as Logged)] as const)],
    ["end", ends.map((e) => [e, key(byId.get(e.request ?? "") as Logged, e)] as const)],
  ] as const) {
    const stated = [...listed].sort(
      ([a, x], [b, y]) => a.frame - b.frame || (x < y ? -1 : x > y ? 1 : 0),
    );
    assert.deepEqual(
      listed.map(([, k]) => k),
      stated.map(([, k]) => k),
    );
    assert.deepEqual(
      listed.map(([e]) => e.id),
      listed.map((_, i) => `${kind}-${i + 1}`),
    );
  }
}

/**
 * Pages whose requests the browser announces, or answers, in an order of its own. They send against
 * the listed order, so that a log left as announced is caught in one take. No server here is slow:
 * a timer's cancel beats an answer because the take gives answers only once the clock has stopped.
 */
/** Six files to fetch, `long` numbers in every other one. */
const jsonFiles = (long: number) =>
  Object.fromEntries(
    [..."abcdef"].map((n, i) => [`${n}.json`, i % 2 ? "1" : `[${"1,".repeat(long)}1]`]),
  );
const RACING: [name: string, onclick: string, files: Record<string, string>][] = [
  [
    "files large and small beside server answers",
    `for (const n of "fedcba") {
      fetch("/" + n + ".json");
      fetch("/api/" + n);
    }`,
    jsonFiles(200_000),
  ],
  [
    "quick cancels",
    `for (let i = 5; i >= 0; i--) {
      const c = new AbortController();
      fetch("/late?" + i, { signal: c.signal }).catch(() => {});
      setTimeout(() => c.abort(), 5 - i);
    }`,
    {},
  ],
  [
    "each request cancelling the one before",
    `let c, v = "";
    for (let i = 0; i < 4; i++) setTimeout(() => {
      v += "a";
      c?.abort();
      c = new AbortController();
      fetch("/late?q=" + v, { signal: c.signal }).catch(() => {});
      fetch("/a.json?" + v);
    }, i * 3);`,
    jsonFiles(0),
  ],
  [
    "fetch, XHR and cancels",
    `for (let i = 3; i >= 0; i--) {
      const x = new XMLHttpRequest();
      x.open("GET", "/c.json?" + i);
      x.send();
      fetch("/b.json?" + i);
      const c = new AbortController();
      fetch("/a.json?c" + i, { signal: c.signal }).catch(() => {});
      c.abort();
    }`,
    jsonFiles(300_000),
  ],
  [
    "a failed request beside a cancelled one to the same address",
    `fetch("/moved", { redirect: "error" }).catch(() => {});
    const c = new AbortController();
    fetch("/moved", { signal: c.signal }).catch(() => {});
    c.abort();`,
    {},
  ],
  [
    "no-cors beside cors",
    `for (let i = 3; i >= 0; i--) {
      fetch("/c.json?" + i, { mode: "no-cors" });
      fetch("/b.json?" + i);
      fetch("/a.json?n" + i, { mode: "no-cors" });
    }`,
    jsonFiles(300_000),
  ],
  [
    "a sandboxed frame beside the page",
    `const f = document.createElement("iframe");
    f.sandbox = "allow-scripts";
    f.srcdoc = "<script>for (let i = 3; i >= 0; i--) { const x = new XMLHttpRequest();" +
      "x.open('GET', 'http://capture.localhost/a.json?s' + i); x.send(); }</script>";
    document.body.append(f);
    for (let i = 3; i >= 0; i--) fetch("/b.json?" + i);`,
    jsonFiles(300_000),
  ],
];

describe("one log over 2 takes, in the stated order", { skip, concurrency: 3 }, () => {
  for (const [i, [name, onclick, files]] of RACING.entries()) {
    test(name, async () => {
      const { app, small } = page(`racing-${i}`, `q.onclick = () => { ${onclick} };`, click);
      writeFileSync(
        join(app, "server.mjs"),
        `export const fetch = (r) =>
          new URL(r.url).pathname === "/moved"
            ? new Response(null, { status: 302, headers: { location: "/a.json" } })
            : new Response("ok");`,
      );
      for (const [file, text] of Object.entries(files)) writeFileSync(join(app, file), text);
      const logs: string[] = [];
      for (let take = 0; take < 2; take++) {
        const run = await work(app, small);
        assert.equal(run.code, 0, JSON.stringify(run.result));
        assert.ok(run.result?.ok);
        const log = readFileSync(run.result.output.events, "utf8");
        const events = JSON.parse(log) as Logged[];
        assertListed(events);
        if (name.startsWith("a failed")) {
          assert.deepEqual(
            events.filter((e) => e.kind === "end").map((e) => e.outcome),
            ["aborted", "failed"],
          );
        }
        logs.push(log);
      }
      assert.equal(logs[1], logs[0]);
    });
  }
});

/** The page tells what it saw as errors of its own, which the take records in `meta.json`. */
const SAY = `const say = (...v) => queueMicrotask(() => { throw new Error("R " + v.join(" ")); });
const show = (p, n = "") =>
  p.then((r) => r.text()).then((t) => say(n, "ok", t), (e) => say(n, "ERR", e.name, e.message));`;

/** Takes of one page, `n` of them, four at a time: each the same in frames and in events.json. */
async function alike(app: string, take: object, n = 2) {
  const takes: { events: string; frames: string; seen: string[] }[] = [];
  for (let at = 0; at < n; at += 4) {
    const some = Array.from({ length: Math.min(4, n - at) }, async () => {
      const run = await work(app, take);
      assert.equal(run.code, 0, JSON.stringify(run.result));
      assert.ok(run.result?.ok);
      const meta = json(run.result.output.meta);
      const events = readFileSync(run.result.output.events, "utf8");
      return { events, frames: meta.hashes.frames as string, seen: meta.pageErrors as string[] };
    });
    takes.push(...(await Promise.all(some)));
  }
  const [first, ...rest] = takes as [(typeof takes)[number], ...typeof takes];
  for (const other of rest) assert.deepEqual(other, first);
  const events = JSON.parse(first.events) as Logged[];
  const urls = new Map(events.map((e) => [e.id, e.url]));
  const sent = new Map(events.map((e) => [e.id, e]));
  /** Every end as logged: the address, how it went and the frames it took. */
  const ends = events
    .filter((e) => e.kind === "end")
    .map((e) => {
      const took = e.frame - (sent.get(e.request ?? "")?.frame ?? 0);
      return [urls.get(e.request ?? ""), e.outcome, took] as const;
    });
  return { ...first, ends };
}

/** Answers with the query it was asked. */
const QUERY = `export const fetch = (r) => new Response(new URL(r.url).search.slice(3));`;
/** A search box as written: every key asks, and every answer is shown as it comes. */
const SEARCH = `${SAY}
q.oninput = () => fetch("/find?q=" + q.value).then((r) => r.text()).then((t) => {
  document.body.dataset.shown = t;
  say(t);
});`;
/** The same, cancelling the search before. */
const LATEST = `${SAY}
let last;
q.oninput = () => {
  last?.abort();
  last = new AbortController();
  show(fetch("/find?q=" + q.value, { signal: last.signal }), q.value);
};`;
const typeCat = [...click, { do: "type", text: "cat" }, { do: "hold", ms: 1500 }];

/** DEBT-94's probes of a cancel and an answer that meet within one step of the clock. */
const MEETING: [name: string, script: string, server: string, outcomes: string][] = [
  [
    "quick cancels",
    `q.onclick = () => { for (let i = 0; i < 6; i++) {
      const c = new AbortController();
      fetch("/a.json?" + i, { signal: c.signal }).catch(() => {});
      setTimeout(() => c.abort(), i);
    } };`,
    "",
    "aborted aborted aborted aborted aborted aborted",
  ],
  [
    "two answers that each cancel the other",
    `q.onclick = () => {
      const a = new AbortController(), b = new AbortController();
      fetch("/api/b", { signal: b.signal }).then(() => a.abort()).catch(() => {});
      fetch("/api/a", { signal: a.signal }).then(() => b.abort()).catch(() => {});
    };`,
    QUERY,
    "aborted answered",
  ],
  [
    "each request cancelling the one before",
    `let c;
    q.oninput = () => {
      c?.abort();
      c = new AbortController();
      fetch("/api?q=" + q.value, { signal: c.signal }).catch(() => {});
      fetch("/a.json?" + q.value);
    };
    q.onclick = () => { for (let i = 0; i < 4; i++) setTimeout(() => {
      q.value += "a";
      q.dispatchEvent(new Event("input"));
    }, i * 3); };`,
    QUERY,
    "answered answered answered answered aborted aborted aborted answered",
  ],
];

describe("an answer that takes film time", { skip, concurrency: 2 }, () => {
  const made = (name: string, script: string, server: string, steps: unknown[], more = {}) => {
    const { app, small } = page(name, script, steps, more);
    if (server) writeFileSync(join(app, "server.mjs"), server);
    writeFileSync(join(app, "a.json"), "1");
    return { app, small };
  };

  test("lands after a later one's, on its own frame, and the page shows the wrong one", async () => {
    const { app, small } = made("slow", SEARCH, QUERY, typeCat, {
      answerMs: { "/find?q=c": 900 },
    });
    const { ends, seen } = await alike(app, small);
    assert.deepEqual(ends, [
      ["/find?q=ca", "answered", 0],
      ["/find?q=cat", "answered", 0],
      ["/find?q=c", "answered", 27],
    ]);
    assert.deepEqual(seen, ["R ca", "R cat", "R c"]);
  });

  test("can be cancelled by a later key, and the log says aborted", async () => {
    const answerMs = { "/find?q=c": 900, "/find?q=ca": 900, "/find?q=cat": 100 };
    const { app, small } = made("cancel", LATEST, QUERY, typeCat, { answerMs });
    const { ends, seen, events } = await alike(app, small);
    assert.deepEqual(
      ends.map(([url, outcome]) => [url, outcome]),
      [
        ["/find?q=c", "aborted"],
        ["/find?q=ca", "aborted"],
        ["/find?q=cat", "answered"],
      ],
    );
    assert.equal(ends[2]?.[2], 3);
    assert.ok(seen.includes("R cat ok cat"), seen.join());
    // The cancel shows on the frame of the key that made it, which sent the next search.
    const logged = JSON.parse(events) as Logged[];
    assert.deepEqual(
      logged.filter((e) => e.outcome === "aborted").map((e) => e.frame),
      logged
        .filter((e) => e.kind === "request")
        .slice(1)
        .map((e) => e.frame),
    );
  });

  test("due at once with others, lands in the order they were sent in", async () => {
    const script = `${SAY}
    q.onclick = () => {
      for (const u of ["/find?q=b", "/find?q=a"]) show(fetch(u));
      setTimeout(() => show(fetch("/find?q=0")), 40);
    };`;
    const answerMs = { "/find?q=a": 200, "/find?q=b": 200, "/find?q=0": 166 };
    const steps = [...click, { do: "hold", ms: 200 }];
    const { app, small } = made("together", script, QUERY, steps, { answerMs });
    const { seen, events } = await alike(app, small);
    const ends = (JSON.parse(events) as Logged[]).filter((e) => e.kind === "end");
    assert.equal(new Set(ends.map((e) => e.frame)).size, 1, "all due on one frame");
    assert.deepEqual(seen, ["R  ok b", "R  ok a", "R  ok 0"]);
  });

  for (const [name, script, more, why] of [
    [
      "a request that never came",
      "",
      { answerMs: { "/find?q=z": 100 } },
      /^answerMs "\/find\?q=z": the page never sent this request; write the address as events\.json/,
    ],
    [
      "an answer due after the last frame",
      `q.onclick = () => fetch("/find?q=a");`,
      { answerMs: { "/find?q=a": 5000 } },
      /^answerMs "\/find\?q=a": its answer is due at [\d.]+ s, after the last frame at [\d.]+ s$/,
    ],
    [
      "a synchronous request",
      `q.onclick = () => { const x = new XMLHttpRequest(); x.open("GET", "/find?q=a", false); x.send(); };`,
      { answerMs: { "/find?q=a": 100 } },
      /^answerMs "\/find\?q=a": a synchronous XMLHttpRequest cannot wait for the film's clock$/,
    ],
    [
      "a negative time",
      "",
      { answerMs: { "/find?q=a": -5 } },
      /^answerMs "\/find\?q=a": -5 is not a whole number/,
    ],
  ] as const) {
    test(`is refused by name: ${name}`, async () => {
      const { app, small } = made(
        `refused-${name.replaceAll(" ", "-")}`,
        script,
        QUERY,
        click,
        more,
      );
      assert.match(failure(await work(app, small)), why);
    });
  }
});

/** Six of one request, answered by the server in the reverse of the order it got them. */
const TWINS = `let n = 0; export const fetch = async () => {
  await new Promise((done) => setTimeout(done, (5 - n++) * 40));
  return new Response("ann");
};`;

/** Sent against the order of their addresses; the answer to the last cancels the one before. */
const SENT = `${SAY}
q.onclick = () => {
  for (let i = 1; i <= 12; i++) show(fetch("/item-" + i + ".json"), i);
  show(fetch("/user"));
  show(fetch("/posts"));
  show(fetch("/save", { method: "POST", body: "x" }));
  const x = new XMLHttpRequest();
  x.open("GET", "/list");
  x.onload = () => say("", "ok", x.responseText);
  x.send();
  const c = new AbortController();
  show(fetch("/slow", { signal: c.signal }));
  fetch("/fast").then(() => {
    say("fast");
    c.abort();
  });
};`;
const PATH = `export const fetch = (r) => new Response(new URL(r.url).pathname);`;

const FRAMED = `${SAY}
q.onclick = () => {
  const f = document.createElement("iframe");
  f.srcdoc = "<script>for (const n of ['f', 'e']) fetch('/find?q=' + n)" +
    ".then((r) => r.text()).then((t) => parent.postMessage(t, '*'))<\\/script>";
  onmessage = (e) => say("frame", e.data);
  document.body.append(f);
  show(fetch("/find?q=p"), "page");
};`;

/** The page is slow to read its own answer, while a web worker's answers may be waiting. */
const SLOW_READER = `const read = Response.prototype.arrayBuffer;
Response.prototype.arrayBuffer = async function () {
  for (let i = 0; i < 5000; i++) {
    await new Promise((done) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = done;
      channel.port2.postMessage(0);
    });
  }
  return read.call(this);
};
const o = document.createElement("p");
document.body.append(o);
q.onclick = () => {
  new Worker("w.js");
  setTimeout(() => fetch("/find?q=p").then((r) => r.text()).then((t) => (o.textContent = t)), 300);
};`;

describe("answers due together", { skip, concurrency: 2 }, () => {
  const made = (name: string, script: string, server: string, hold: number, more = {}) => {
    const { app, small } = page(name, script, [...click, { do: "hold", ms: hold }], more);
    writeFileSync(join(app, "server.mjs"), server);
    return { app, small };
  };

  for (const [name, more] of [
    ["with nothing said", {}],
    ["when timed", { answerMs: { "/api/user": 200 } }],
  ] as const) {
    test(`twins land in the order sent, ${name}`, async () => {
      const script = `${SAY}
      q.onclick = () => { for (let i = 0; i < 6; i++) show(fetch("/api/user"), i); };`;
      const { app, small } = made(`twins-${name.replaceAll(" ", "-")}`, script, TWINS, 300, more);
      const { seen } = await alike(app, small);
      assert.deepEqual(
        seen,
        [0, 1, 2, 3, 4, 5].map((i) => `R ${i} ok ann`),
      );
    });
  }

  test("land in the order sent with nothing said, whatever their addresses", async () => {
    const { app, small } = made("sent", SENT, PATH, 300);
    const items = Array.from({ length: 12 }, (_, i) => i + 1);
    for (const i of items) writeFileSync(join(app, `item-${i}.json`), String(i));
    const { seen, ends } = await alike(app, small);
    assert.deepEqual(seen, [
      ...items.map((i) => `R ${i} ok ${i}`),
      "R  ok /user",
      "R  ok /posts",
      "R  ok /save",
      "R  ok /list",
      "R  ok /slow",
      "R fast",
    ]);
    assert.deepEqual(
      ends.filter(([, outcome]) => outcome !== "answered"),
      [],
    );
  });

  test("count an inner frame's in the order sent", async () => {
    const { app, small } = made("framed", FRAMED, QUERY, 300);
    const { seen } = await alike(app, small, 4);
    assert.deepEqual(seen, ["R page ok p", "R frame f", "R frame e"]);
  });

  test("are not late because a web worker's answer waits", async () => {
    const answerMs = Object.fromEntries([0, 1, 2].map((i) => [`/find?q=w${i}`, 800]));
    const frames: string[] = [];
    for (const [name, more] of [
      ["held", { answerMs }],
      ["free", {}],
    ] as const) {
      const { app, small } = made(`reader-${name}`, SLOW_READER, QUERY, 1100, more);
      writeFileSync(
        join(app, "w.js"),
        `for (let i = 0; i < 3; i++) fetch("/find?q=w" + i).then((r) => r.text());`,
      );
      frames.push((await alike(app, small, 1)).frames);
    }
    assert.equal(frames[0], frames[1]);
  });
});

describe("a cancel meeting an answer", { skip, concurrency: 2 }, () => {
  for (const [i, [name, script, server, outcomes]] of MEETING.entries()) {
    test(`${name}: one winner in 8 takes`, async () => {
      const { app, small } = page(`meeting-${i}`, script, click);
      if (server) writeFileSync(join(app, "server.mjs"), server);
      writeFileSync(join(app, "a.json"), "1");
      const { ends } = await alike(app, small, 8);
      assert.equal(ends.map(([, outcome]) => outcome).join(" "), outcomes);
    });
  }
});

/** Answers with what reached it: the method, the page's own header names and the body. */
const ECHO = `export const fetch = async (r) => {
  if (new URL(r.url).pathname === "/accept") {
    return new Response("[" + r.headers.get("accept") + "]");
  }
  const own = /^(user-agent|sec-|accept-|referer|origin|proxy|connection|host|pragma|cache)/;
  const names = [...r.headers.keys()].filter((n) => !own.test(n)).sort();
  return new Response([r.method, names.join(","), await r.text()].join(" "));
};`;

const refused = (n: string, why: string) =>
  `R ${n} ERR TypeError Failed to execute 'fetch' on 'Window': ${why}`;
const OK = "R  ok GET accept ";

/** What each page sees without a recorder's hand in it, as on main. */
const UNTOUCHED: [name: string, top: string, onclick: string, seen: string[]][] = [
  [
    "a class of its own called Request",
    `class Request { constructor(title) { this.title = title; } }`,
    `show(fetch("/x"))`,
    [OK],
  ],
  [
    "a function of its own called Request",
    `function Request(title) { return { title }; }`,
    `show(fetch("/x"))`,
    [OK],
  ],
  [
    "a fetch from a sandboxed frame",
    "",
    `const f = document.createElement("iframe");
    f.sandbox = "allow-scripts";
    onmessage = (e) => say("frame:", e.data);
    f.srcdoc = "<script>fetch('http://capture.localhost/x').then(r => r.text()).then(" +
      "t => parent.postMessage('ok ' + t, '*'), e => parent.postMessage('ERR ' + e.name, '*'))<\\/script>";
    document.body.append(f);`,
    ["R frame: ok GET accept "],
  ],
  [
    "a synchronous request from a sandboxed frame, which ends",
    "",
    `const f = document.createElement("iframe");
    f.sandbox = "allow-scripts";
    onmessage = (e) => say("frame:", e.data);
    f.srcdoc = "<script>var x = new XMLHttpRequest(); x.open('GET', 'http://capture.localhost/x', false);" +
      "try { x.send(); parent.postMessage('ok ' + x.responseText, '*') } catch (e) { parent.postMessage('ERR ' + e.name, '*') }<\\/script>";
    document.body.append(f);`,
    ["R frame: ok GET accept "],
  ],
  [
    "an Accept of its own that is empty, or looks like the recorder's",
    "",
    `const ask = (n, accept) => fetch("/accept", { headers: { accept } })
      .then((r) => r.text()).then((t) => say(n, t));
    ask("empty", "").then(() => ask("alike", "a/b, x-capture/sync"));`,
    ["R empty []", "R alike [a/b, x-capture/sync]"],
  ],
  [
    "Headers and Request accessors of its own, which see nothing and break nothing",
    `const saw = [];
    const { get } = Headers.prototype;
    const real = Object.getOwnPropertyDescriptor(Request.prototype, "headers");
    Headers.prototype.append = () => { saw.push("append"); throw new Error("no"); };
    Headers.prototype.get = function (name) { saw.push("get"); return get.call(this, name); };
    Object.defineProperty(Request.prototype, "headers",
      { get() { saw.push("headers"); return real.get.call(this); } });`,
    `show(fetch(new Request("/x", { method: "POST", body: "b" }))).then(() => say("saw", saw.join()))`,
    ["R  ok POST accept,content-type b", "R saw "],
  ],
  [
    "a patched setRequestHeader",
    "",
    `const set = XMLHttpRequest.prototype.setRequestHeader;
    const sent = [];
    XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
      sent.push(k + "=" + v);
      return set.call(this, k, v);
    };
    const x = new XMLHttpRequest();
    x.open("GET", "/x");
    x.setRequestHeader("a", "1");
    x.onload = () => say("headers", sent.join(";"));
    x.send();`,
    ["R headers a=1"],
  ],
  [
    "a wrapped Request",
    "",
    `let built = 0;
    const Real = window.Request;
    window.Request = class extends Real { constructor(...a) { super(...a); built++; } };
    show(fetch("/x")).then(() => say("built", built));`,
    [OK, "R built 0"],
  ],
  [
    "the errors of calls the browser refuses",
    "",
    `show(fetch("http://[bad"), "address");
    show(fetch("/x", { body: "a" }), "body");
    show(fetch("/x", { headers: { "a b": "1" } }), "header");
    const r = new Request("/x", { method: "POST", body: "a" });
    show(fetch(r), "one").then(() => show(fetch(r), "two"));`,
    [
      refused("address", "Failed to parse URL from http://[bad"),
      refused("body", "Request with GET/HEAD method cannot have body."),
      refused("header", "Invalid name"),
      "R one ok POST accept,content-type a",
      refused(
        "two",
        "Cannot construct a Request with a Request object that has already been used.",
      ),
    ],
  ],
];

describe("a page sees what it would unrecorded", { skip, concurrency: 3 }, () => {
  for (const [i, [name, top, onclick, seen]] of UNTOUCHED.entries()) {
    test(name, async () => {
      const script = `${SAY}\n${top}\nq.onclick = () => { ${onclick} };`;
      const { app, small } = page(`untouched-${i}`, script, click);
      writeFileSync(join(app, "server.mjs"), ECHO);
      const run = await work(app, small);
      assert.equal(run.code, 0, JSON.stringify(run.result));
      assert.ok(run.result?.ok);
      const errors = json(run.result.output.meta).pageErrors as string[];
      assert.deepEqual([...errors].sort(), [...seen].sort());
    });
  }
});

/**
 * Things a page starts after the last frame: none may change when the take ends. At one frame a
 * second only the first is taken, and the timer fires after it.
 */
describe("after the last frame", { skip, concurrency: 3 }, () => {
  const slow = `export const fetch = async (request) => {
    if (new URL(request.url).pathname === "/poll") {
      await new Promise((done) => setTimeout(done, 40_000));
    }
    return new Response("ok");
  };`;

  const late = async (name: string, script: string, more: object = { fps: 1 }, at = 700) => {
    const { app, small } = page(name, `setTimeout(() => { ${script} }, ${at});`, [], {
      // Under the 40 s of the slow answer: a take that waited for it would still run out.
      limitMs: 30_000,
      ...more,
    });
    writeFileSync(join(app, "server.mjs"), slow);
    const steps = [
      { do: "hold", ms: 40 },
      { do: "hold", ms: "fps" in more ? 500 : 1010 },
    ];
    let first = 0;
    const run = await work(app, { ...small, steps }, { onStep: () => (first ||= Date.now()) });
    const span = Date.now() - first;
    assert.equal(run.code, 0, JSON.stringify(run.result));
    assert.ok(run.result?.ok);
    // The step limit leaves room for a slow start, so it cannot show that the take did not wait:
    // the span from the first step's end to the worker's exit can, and the start is not part of it.
    assert.ok(span < 8000, `the take went on for ${span} ms after its first step`);
    const { frameCount, fps } = run.result.output;
    const events = json(run.result.output.events) as Logged[];
    const requests = events.filter((e) => e.kind === "request");
    const ends = events.filter((e) => e.kind === "end");
    assert.deepEqual(
      ends.map((e) => [e.request, e.outcome, e.status, e.frame, e.t]),
      requests.map((r) => [
        r.id,
        "open",
        undefined,
        frameCount,
        Math.round((frameCount * 1000) / fps) / 1000,
      ]),
    );
    return requests.length;
  };

  test("an answer that takes 40 s is not waited for, at 30 frames a second", async () => {
    // The tape ends at 1050 ms of its own time, 500 ms after the page's; the last frame is at 1033.
    assert.equal(await late("late-30fps", `fetch("/poll")`, {}, 1540), 1);
  });

  test("an answer that has arrived is still open", async () => {
    assert.equal(await late("late-answered", `fetch("/x")`), 1);
  });

  test("a long poll, an XHR, an EventSource and images together do not hold the take", async () => {
    const script = `fetch("/poll");
      const x = new XMLHttpRequest(); x.open("GET", "/poll"); x.send();
      new EventSource("/poll");
      new Image().src = "/poll";
      document.body.append(Object.assign(new Image(), { src: "/poll?2" }));`;
    // Only the fetch and the XHR are requests the log names.
    assert.equal(await late("late-waiting", script), 2);
  });

  for (const [name, script] of [
    ["poll-again", `const again = () => fetch("/x").then(again); again();`],
    ["reload", `location.reload()`],
    ["navigate", `location.href = "/index.html?next"`],
    ["navigate-slow", `location.href = "/poll"`],
    ["busy", `window.__busy = 1`],
  ] as const) {
    test(`${name} does not hold the take`, async () => {
      const sent = await late(`late-${name}`, script);
      // No answer is given after the last frame, so the page that sends on each one sends once.
      if (name === "poll-again") assert.equal(sent, 1);
    });
  }
});

/** Types `zz` at the end of the first line and saves. */
const edit = [
  { do: "move", to: { editor: { line: 1 } } },
  { do: "click" },
  { do: "type", text: "zz" },
  { do: "press", key: "ControlOrMeta+s" },
];

describe("the film's own files", { skip }, () => {
  test("a save through a link inside app/ changes the copy only", async () => {
    const { app, small } = page("link-in", "", edit);
    writeFileSync(join(app, "real.js"), "// original\n");
    symlinkSync("real.js", join(app, "link.js"));
    const run = await work(app, { ...small, editor: { ...tape.editor, file: "link.js" } });
    assert.equal(run.code, 0, JSON.stringify(run.result));
    assert.equal(readFileSync(join(app, "real.js"), "utf8"), "// original\n");
    assert.equal(readFileSync(join(run.dir, "out/saved/link.js"), "utf8"), "// originalzz\n");
  });

  test("a link leading out of app/ is refused by name", async () => {
    const { app, small } = page("link-out", "", edit);
    const secret = join(scratch, "secret.js");
    writeFileSync(secret, "// mine\n");
    symlinkSync(secret, join(app, "out.js"));
    const run = await work(app, small);
    assert.equal(failure(run), "app/out.js is a link that leads outside app/");
    assert.equal(readFileSync(secret, "utf8"), "// mine\n");
  });

  for (const [name, outDir] of [
    ["is app/", (app: string) => app],
    ["holds app/", () => scratch],
    ["is inside app/", (app: string) => join(app, "out")],
  ] as const) {
    test(`an outDir that ${name} is refused with nothing touched`, async () => {
      const { app, small } = page(`overlap-${runs}`, "", []);
      writeFileSync(join(app, "events.json"), "user data");
      writeFileSync(join(app, "meta.json"), "user data");
      const before = readdirSync(app);
      const run = await work(app, small, { outDir: outDir(app) });
      assert.match(failure(run), /^outDir: it overlaps the app folder/);
      assert.deepEqual(readdirSync(app), before);
      assert.equal(readFileSync(join(app, "meta.json"), "utf8"), "user data");
      assert.ok(!existsSync(join(app, "out")));
    });
  }

  test("an editor file with # in its name is shown, not an empty editor", async () => {
    const { app, small } = page("hash", "", [
      { do: "mark", name: "second", target: { editor: { line: 2 } } },
    ]);
    writeFileSync(join(app, "a#b.js"), "one();\ntwo();\n");
    const run = await work(app, { ...small, editor: { ...tape.editor, file: "a#b.js" } });
    assert.equal(run.code, 0, JSON.stringify(run.result));
  });
});

describe("a server that never returns", { skip, concurrency: 2 }, () => {
  const stuck = (name: string, limitMs: number) => {
    const made = page(name, `q.onclick = () => fetch("/x");`, click, { limitMs });
    writeFileSync(join(made.app, "server.mjs"), "export const fetch = () => { for (;;); };");
    return made;
  };

  test("runs into the step limit and leaves nothing running", async () => {
    const { app, small } = stuck("spin", runsOutMs);
    const run = await work(app, small);
    assert.match(
      failure(run),
      /^step \d \(\w+\): ran past its limit of 20000 ms: still waiting for .*\/x /,
    );
    assert.deepEqual(await survivors(run.children), []);
  });

  test("still stops on SIGTERM", async () => {
    const { app, small } = stuck("spin-stop", 80_000);
    let timer: NodeJS.Timeout | undefined;
    const run = await work(app, small, {
      onStep: (message, worker) => {
        // The click that follows the move is the one the server never answers.
        if (message.startsWith("step 2 ")) {
          timer = setTimeout(() => worker.kill("SIGTERM"), 2000);
        }
      },
    });
    clearTimeout(timer);
    assert.match(failure(run), /the take was stopped$/);
    assert.deepEqual(await survivors(run.children), []);
  });
});

test("brackets are not coloured, matched or not", { skip }, async (t) => {
  const app = join(scratch, "brackets");
  mkdirSync(app);
  writeFileSync(join(app, "main.js"), "f(a[0]));\n");
  const browser = await chromium.launch();
  const gate = await openGate();
  t.after(async () => {
    await browser.close();
    gate.close();
  });
  const context = await browser.newContext();
  await serve(context, app, "main.js", gate, {
    onCall: () => undefined,
    onEnd: () => {},
    onSave: () => {},
  });
  const tab = await context.newPage();
  await tab.goto(`${ORIGIN}/_rig/screen.html`);
  await openEditor(tab, "main.js", 29);
  await tab.waitForSelector(".view-line span");
  const coloured = await tab
    .locator('.view-line [class*="bracket-highlighting"], .view-line [class*="unexpected"]')
    .count();
  assert.equal(coloured, 0);
});

test("the gate's port answers only the take's own browser", { skip }, async (t) => {
  const app = join(scratch, "gate-port");
  mkdirSync(app);
  writeFileSync(join(app, "main.js"), "original");
  const browser = await chromium.launch();
  const gate = await openGate();
  t.after(async () => {
    await browser.close();
    gate.close();
  });
  const hooks = { onCall: () => undefined, onEnd: () => {}, onSave: () => {} };
  await serve(await browser.newContext(), app, "main.js", gate, hooks);

  const { port } = new URL(gate.proxy.server);
  const secret = `${gate.proxy.username}:${gate.proxy.password}`;
  const ask = (path: string, user?: string, method = "GET") =>
    new Promise<number | undefined>((done) => {
      const headers = user
        ? { "proxy-authorization": `Basic ${Buffer.from(user).toString("base64")}` }
        : {};
      request({ port, path, method, headers }, (reply) => {
        reply.resume();
        done(reply.statusCode);
      }).end(method === "POST" ? "other" : undefined);
    });

  // A web page that found the port can only send a path.
  assert.equal(await ask("/main.js"), 403);
  assert.equal(await ask("/main.js", secret), 403);
  assert.equal(await ask(`${ORIGIN}/main.js`), 407);
  assert.equal(await ask(`${ORIGIN}/main.js`, "take:guess"), 407);
  assert.equal(await ask(`${ORIGIN}/main.js`, secret), 200);
  assert.equal(await ask(`${ORIGIN}/_rig/save`, secret, "POST"), 404);
  assert.equal(readFileSync(join(app, "main.js"), "utf8"), "original");
  assert.equal(gate.blocked(), undefined);
});

test("a save that fails fails its step", { skip }, async () => {
  const { app, small } = page("read-only", "", []);
  writeFileSync(join(app, "locked.js"), "// locked\n");
  chmodSync(join(app, "locked.js"), 0o444);
  const run = await work(app, {
    ...small,
    editor: { ...tape.editor, file: "locked.js" },
    steps: edit,
  });
  assert.match(failure(run), /^step 4 \(press\): .*locked\.js could not be saved/s);
});

test("a link that loops is refused before anything is recorded", { skip }, async () => {
  const { app, small } = page("loop", "", []);
  symlinkSync(".", join(app, "loop"));
  const run = await work(app, small);
  assert.equal(failure(run), "app/loop is a link that loops back on itself");
  assert.deepEqual(readdirSync(join(run.dir, "out/frames.noindex")), []);
});

describe("a worker's request that never finishes", { skip, concurrency: 3 }, () => {
  for (const [name, start, script] of [
    ["a web worker that never reads it", "Worker", `fetch("/data.json")`],
    ["a shared worker", "SharedWorker", `fetch("/data.json").then((r) => r.json())`],
  ] as const) {
    test(`from ${name} is named when the step runs out`, async () => {
      const { app, small } = page(
        `unread-${start}`,
        `q.onclick = () => new ${start}("w.js");`,
        click,
        { limitMs: runsOutMs },
      );
      writeFileSync(join(app, "w.js"), script);
      writeFileSync(join(app, "data.json"), "1");
      const error = failure(await work(app, small));
      assert.match(
        error,
        /ran past its limit of 20000 ms: still waiting for http:\/\/capture\.localhost\//,
      );
      assert.match(error, /shared worker/);
    });
  }
});

describe("the page's own clock", { skip, concurrency: 3 }, () => {
  /** What one take's page sent to `/r?`, in order. */
  const told = (run: Awaited<ReturnType<typeof work>>) => {
    assert.ok(run.result?.ok, JSON.stringify(run.result));
    const events = json(run.result.output.events) as { url?: string }[];
    return events.flatMap(({ url }) =>
      url?.startsWith("/r?") ? [JSON.parse(decodeURIComponent(url.slice(3)))] : [],
    );
  };
  const report = [...click, { do: "hold", ms: 300 }];
  /** Two takes at once, which must give the same frames. */
  const twice = async (name: string, script: string) => {
    const { app, small } = page(name, script, report);
    const takes = await Promise.all([work(app, small), work(app, small)]);
    const [first, second] = takes.map(
      (run) => run.result?.ok && json(join(run.dir, "out/meta.json")).hashes.frames,
    );
    const said = takes.map(told);
    assert.equal(first, second);
    return said[0] ?? [];
  };

  test("performance.now() and the frame timestamp start at 1000 in every take", async () => {
    const said = await twice(
      "clock-writes",
      `const out = document.body.appendChild(document.createElement("pre"));
       const load = performance.now();
       let first;
       const draw = (at) => {
         first ??= at;
         out.textContent = [load, performance.now(), at].join(" ");
         requestAnimationFrame(draw);
       };
       requestAnimationFrame(draw);
       q.onclick = () => fetch("/r?" + JSON.stringify([load, first]));`,
    );
    assert.deepEqual(said, [[1000, 1008]]);
  });

  test("a frame callback racing a 5 ms timer wins the same races in every take", async () => {
    const [won] = await twice(
      "clock-race",
      `const out = document.body.appendChild(document.createElement("pre"));
       setInterval(() => {
         let won;
         const by = (name) => { if (!won) out.textContent += (won = name); };
         setTimeout(() => by("t"), 5);
         requestAnimationFrame(() => by("f"));
       }, 37);
       q.onclick = () => fetch("/r?" + JSON.stringify(out.textContent));`,
    );
    // Races start at 1037, 1074, 1111 and 1148; a frame callback waits for a multiple of 16.
    assert.match(won, /^fttf/);
  });

  test("inner frames made at any moment, and after a save, read the page's clock", async () => {
    // `Date.now() - performance.now()` is one number in every document, whenever it was made.
    // `timeOrigin` is read before any other clock call, in the page and in each frame.
    const { app, small } = page(
      "clock-frames",
      `const origin = performance.timeOrigin;
       const apart = (w) => [w.performance.timeOrigin, w.Date.now() - w.performance.now()];
       const frame = (set = () => {}) => {
         const f = document.createElement("iframe");
         set(f);
         document.body.append(f);
         return f;
       };
       const made = () => [
         frame(),
         frame((f) => (f.srcdoc = "x")),
         frame((f) => (f.src = "inner.html")),
       ];
       const load = [origin, performance.now(), Date.now()];
       const early = made();
       const inner = early[0].contentWindow.performance;
       const blank = [inner.timeOrigin, inner.now()];
       q.onclick = () => {
         const late = made();
         early[2].src = "inner.html?again";
         setTimeout(() => {
           const inner = [...early, ...late].map((f) => apart(f.contentWindow));
           fetch("/r?" + JSON.stringify({ load, blank, apart: [apart(window), ...inner] }));
         }, 200);
       };`,
      [
        ...click,
        { do: "move", to: { editor: { line: 1, column: 1 } } },
        { do: "click" },
        { do: "press", key: "ControlOrMeta+s" },
        ...click,
      ],
    );
    writeFileSync(join(app, "inner.html"), "<p>inner</p>");
    const [before, after] = told(await work(app, small));
    const epoch = Date.parse("2026-01-01T12:00:00Z");
    // The date the page loads at, and `timeOrigin`, are what they were before the clock had a start.
    assert.deepEqual(before.load, [epoch, 1000, epoch + 600_000]);
    assert.deepEqual(before.blank, [epoch, 1000]);
    const same = Array(7).fill([epoch, epoch + 599_000]);
    assert.deepEqual(before.apart, same);
    assert.deepEqual(after.apart, same);
    assert.equal(after.load[0], epoch);
    assert.ok(after.load[1] > 1000, "a page loaded again goes on from where the clock was");
  });
});
