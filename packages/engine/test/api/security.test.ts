/**
 * The engine's security surface against a real engine: private files, the gate page's token, Host
 * and Origin checks, body caps, and film paths that resolve only to registered folders.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { connect as tcp } from "node:net";
import { join } from "node:path";
import { describe } from "node:test";
import { fileURLToPath } from "node:url";
import { serve } from "../../src/api/index.ts";
import { runtimeListen } from "../../src/api/transport/index.ts";
import {
  type EngineClient,
  EngineError,
  enginePaths,
  writeRegistry,
} from "../../src/client/index.ts";
import { apart } from "../helpers/apart.ts";
import { stopPid } from "../helpers/child-exit.ts";
import { onEnd } from "../helpers/limits.ts";
import { test, waitMs } from "../helpers/spawning.ts";
import { reach, readLock, stopEngine, withHome } from "./helpers.ts";

interface Raw {
  port?: number;
  socketPath?: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  /** A body sent whole, or the size of one streamed in chunks. */
  body?: string | { chunked: number };
}

/** One HTTP request with exactly these headers; a connection reset is status -1. */
function raw(r: Raw): Promise<{ status: number; text: string }> {
  return new Promise((resolve) => {
    const target = r.socketPath
      ? { socketPath: r.socketPath }
      : { host: "127.0.0.1", port: r.port };
    const headers = { ...r.headers };
    if (typeof r.body === "object") headers["transfer-encoding"] = "chunked";
    const req = request({ ...target, method: r.method, path: r.path, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        text += c;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", () => resolve({ status: -1, text: "" }));
    if (typeof r.body === "object") {
      const chunk = Buffer.alloc(16 * 1024, 97);
      for (let sent = 0; sent < r.body.chunked; sent += chunk.length) req.write(chunk);
      req.end();
    } else {
      req.end(r.body);
    }
  });
}

/** Sends `text` byte for byte over TCP (node:http would rewrite an empty Host) and returns the reply. */
function rawTcp(port: number, text: string): Promise<string> {
  return new Promise((resolve) => {
    let reply = "";
    const socket = tcp(port, "127.0.0.1", () => socket.write(text));
    socket.setEncoding("utf8");
    socket.setTimeout(waitMs(), () => socket.destroy());
    socket.on("data", (chunk: string) => {
      reply += chunk;
    });
    socket.on("close", () => resolve(reply));
    socket.on("error", () => resolve(reply));
  });
}

const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
const FORM = { "content-type": "application/x-www-form-urlencoded" };

/** An engine on a fresh home with the toy film's research gate open. */
function withOpenGate(
  fn: (g: {
    home: string;
    film: string;
    root: string;
    client: EngineClient;
    url: URL;
    port: number;
  }) => Promise<void>,
) {
  return withHome(async ({ home, film, root }) => {
    const client = await reach({ home });
    await client.submit({ film, step: "research" });
    const url = new URL((await client.gateOpen({ film, stage: "research" })).url);
    await fn({ home, film, root, client, url, port: Number(url.port) });
  });
}

/** Sets or clears the flag under which macOS refuses to remove `file`. */
function immutable(file: string, on: boolean) {
  execFileSync("chflags", [on ? "uchg" : "nouchg", file]);
}

/**
 * A fresh home for an engine served inside this process. Its lock names this process, so any lock
 * left is removed before `withHome` would signal it.
 */
function withInProcessHome(fn: (home: string) => Promise<void>) {
  return withHome(async ({ home }) => {
    try {
      await fn(home);
    } finally {
      rmSync(enginePaths(home).lock, { force: true });
    }
  });
}

const MAIN = fileURLToPath(new URL("../../src/main.ts", import.meta.url));

/** The PID in the lock file; undefined while there is none or it is half written. */
function lockPid(home: string): number | undefined {
  try {
    return readLock(home)?.pid;
  } catch {
    return undefined;
  }
}

const { openDb } = process.versions.bun
  ? await import("../../src/journal/db/bun.ts")
  : await import("../../src/journal/db/node.ts");

/** The spawned engine's exit; with two @types/node versions installed, ChildProcess loses it. */
interface Exits {
  once(event: "exit", listener: () => void): void;
}

/** Starts an engine on `home` and blocks this thread until it has written its lock. */
function startBlocking(home: string, spawned: (engine: ReturnType<typeof spawn>) => void) {
  const engine = spawn(process.execPath, [MAIN, "serve"], {
    cwd: home,
    env: { ...process.env, FRAMEVISE_HOME: home },
    stdio: "ignore",
  });
  // Told before the wait, so a start that fails is waited for too, and stopped if the test ends.
  spawned(engine);
  onEnd(() => stopPid(engine.pid ?? -1, 2_000));
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + waitMs();
  while (lockPid(home) !== engine.pid) {
    if (Date.now() > deadline) {
      engine.kill("SIGKILL");
      throw new Error("the second engine wrote no lock");
    }
    Atomics.wait(pause, 0, 0, 10);
  }
  return engine;
}

/**
 * A database for the first engine that starts a second one on `home` at the point where the first
 * releases its journal, and holds the first there until the second answers.
 */
function startingOnRelease(home: string) {
  let second: ReturnType<typeof startBlocking> | undefined;
  const open: typeof openDb = (path) => {
    const db = openDb(path);
    return {
      ...db,
      close: () => {
        db.close();
        second ??= startBlocking(home, (engine) => {
          second = engine;
        });
      },
    };
  };
  return { openDb: open, second: () => second };
}

async function gateStatus(client: EngineClient, film: string) {
  return (await client.status({ film })).gates[0]?.status;
}

/** The Fetch Metadata a browser adds to a form POST that navigates the page. */
const NAVIGATE = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };

/** The round the page's form carries now. */
async function roundOf(url: URL, port: number) {
  return seenOn((await raw({ port, method: "GET", path: `${url.pathname}${url.search}` })).text);
}

/** Posts the page's Approve with exactly these headers on top of the form's. */
async function approve(url: URL, port: number, headers: Record<string, string>) {
  const seen = await roundOf(url, port);
  return raw({
    port,
    method: "POST",
    path: `${url.pathname}/decide${url.search}`,
    headers: { ...FORM, ...headers },
    body: `verdict=approve&seen=${seen}`,
  });
}

describe("engine security", () => {
  test("keeps its files private, the token out of the lock and the log, and removes them on stop", () =>
    withOpenGate(async ({ home, client, url }) => {
      const paths = enginePaths(home);
      const token = readFileSync(paths.token, "utf8");
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(url.searchParams.get("token"), token);
      for (const file of [paths.token, paths.socket, paths.lock]) assert.equal(mode(file), "600");
      assert.equal(mode(home), "700");
      assert.equal(readFileSync(paths.lock, "utf8").includes(token), false);

      await assert.rejects(client.status({ film: "relative" }), EngineError);
      assert.equal(readFileSync(paths.log, "utf8").includes(token), false);

      await stopEngine(home);
      for (const file of [paths.lock, paths.socket, paths.token]) {
        assert.equal(existsSync(file), false, `${file} is left after stop`);
      }
    }));

  // The lock goes last: a file whose removal fails must leave the lock in place.
  for (const name of ["socket", "token"] as const) {
    test(
      `stop keeps the lock while the ${name} is still there`,
      {
        skip: process.platform !== "darwin",
      },
      () =>
        withInProcessHome(async (home) => {
          const paths = enginePaths(home);
          const engine = await serve({ home, log: () => {} });
          immutable(paths[name], true);
          try {
            await assert.rejects(engine.stop());
            assert.equal(existsSync(paths.lock), true);
          } finally {
            immutable(paths[name], false);
          }
        }),
    );
  }

  test("a failed start removes its token and leaves a lock it did not write", () =>
    withInProcessHome(async (home) => {
      const paths = enginePaths(home);
      const failed = serve({
        home,
        log: () => {},
        listen: async (options, handler) => {
          if (!("unix" in options)) return runtimeListen(options, handler);
          writeFileSync(paths.lock, "{}");
          throw new Error("no socket");
        },
      });
      await assert.rejects(failed, /no socket/);
      assert.equal(existsSync(paths.token), false);
      assert.equal(readFileSync(paths.lock, "utf8"), "{}");
    }));

  test("a start right after a stop works", () =>
    withInProcessHome(async (home) => {
      const first = await serve({ home, log: () => {} });
      await first.stop();
      const second = await serve({ home, log: () => {} });
      try {
        const client = await reach({ home, autostart: false });
        assert.equal((await client.info()).pid, process.pid);
      } finally {
        await second.stop();
      }
    }));

  const stops: [string, (home: string, db: typeof openDb) => Promise<void>][] = [
    [
      "stop",
      async (home, db) => {
        const engine = await serve({ home, openDb: db, log: () => {} });
        await engine.stop();
      },
    ],
    [
      "a failed start",
      (home, db) =>
        assert.rejects(
          serve({
            home,
            openDb: db,
            log: () => {},
            listen: async (options, handler) => {
              if (!("unix" in options)) return runtimeListen(options, handler);
              throw new Error("no socket");
            },
          }),
          /no socket/,
        ),
    ],
  ];
  for (const [label, stopping] of stops) {
    const name = `${label} leaves the files of an engine that takes the journal from it`;
    test(name, () =>
      withHome(async ({ home }) => {
        const paths = enginePaths(home);
        const release = startingOnRelease(home);
        try {
          await stopping(home, release.openDb);
          const second = release.second();
          assert.ok(second, "the journal was never released");
          for (const file of [paths.socket, paths.token, paths.lock]) {
            assert.equal(existsSync(file), true, `${file} of the second engine is gone`);
          }
          assert.equal(lockPid(home), second.pid);
          const client = await reach({ home, autostart: false });
          assert.equal((await client.info()).pid, second.pid);
        } finally {
          const second = release.second();
          if (second && second.exitCode === null && second.signalCode === null) {
            const exited = new Promise<void>((resolve) =>
              (second as unknown as Exits).once("exit", resolve),
            );
            if (second.kill("SIGTERM")) await exited;
          }
          // A lock naming this process would have `withHome` signal the test runner.
          if (lockPid(home) === process.pid) rmSync(paths.lock, { force: true });
        }
      }),
    );
  }

  test("the page answers only its own loopback Host", () =>
    withOpenGate(async ({ url, port }) => {
      const path = `${url.pathname}${url.search}`;
      const get = (host: string) => raw({ port, method: "GET", path, headers: { host } });
      assert.equal((await get(`evil.example:${port}`)).status, 403);
      assert.equal((await get("127.0.0.1")).status, 403);
      assert.equal((await get(`127.0.0.1:${port + 1}`)).status, 403);
      assert.equal((await get(`127.0.0.1:${port}`)).status, 200);
      assert.equal((await get(`localhost:${port}`)).status, 200);
    }));

  test("odd Host headers sent byte for byte are never served and never echo the token", () =>
    withOpenGate(async ({ home, client, film, url, port }) => {
      const target = `${url.pathname}${url.search}`;
      const token = url.searchParams.get("token") ?? "";
      const end = "Connection: close\r\n\r\n";
      const cases: [string, string][] = [
        ["empty Host", `GET ${target} HTTP/1.1\r\nHost: \r\n${end}`],
        ["HTTP/1.0 without Host", `GET ${target} HTTP/1.0\r\n\r\n`],
        ["HTTP/1.1 without Host", `GET ${target} HTTP/1.1\r\n${end}`],
        [
          "absolute target, evil Host",
          `GET http://127.0.0.1:${port}${target} HTTP/1.1\r\nHost: evil.example\r\n${end}`,
        ],
        [
          "own Host, then an evil one",
          `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nHost: evil.example\r\n${end}`,
        ],
        [
          "port with junk",
          `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}.evil.example\r\n${end}`,
        ],
        ["upper-case LOCALHOST", `GET ${target} HTTP/1.1\r\nHost: LOCALHOST:${port}\r\n${end}`],
      ];
      for (const [label, text] of cases) {
        const reply = await rawTcp(port, text);
        const status = /^HTTP\/1\.[01] (\d{3})/.exec(reply)?.[1];
        assert.notEqual(status, "200", `${label}: served`);
        assert.equal(reply.includes(token), false, `${label}: echoed the token`);
      }
      assert.equal(readFileSync(enginePaths(home).log, "utf8").includes(token), false);
      assert.equal(await gateStatus(client, film), "pending");
    }));

  test("the page refuses near-miss tokens and a token sent only in the body", () =>
    withOpenGate(async ({ client, film, url, port }) => {
      const token = url.searchParams.get("token") ?? "";
      const tries = ["", token.slice(0, 42), `${token}x`, token.toUpperCase(), `${token}%00`];
      for (const t of tries) {
        const r = await raw({ port, method: "GET", path: `${url.pathname}?token=${t}` });
        assert.equal(r.status, 403, `token ${JSON.stringify(t)}`);
      }
      const inBody = await raw({
        port,
        method: "POST",
        path: `${url.pathname}/decide`,
        headers: FORM,
        body: `token=${token}&verdict=approve`,
      });
      assert.equal(inBody.status, 403);
      const markup = await raw({ port, method: "GET", path: `/gate/%3Cscript%3E${url.search}` });
      assert.equal(markup.status, 404);
      assert.equal(markup.text.includes("<script>"), false);
      assert.equal(await gateStatus(client, film), "pending");
    }));

  test("a decision posted from another origin is refused", () =>
    withOpenGate(async ({ client, film, url, port }) => {
      const path = `${url.pathname}/decide${url.search}`;
      const seen = await roundOf(url, port);
      const post = (headers: Record<string, string>) =>
        raw({
          port,
          method: "POST",
          path,
          headers: { ...FORM, ...headers },
          body: `verdict=changes&note=again&seen=${seen}`,
        });

      assert.equal((await post({ origin: "http://evil.example" })).status, 403);
      assert.equal((await post({ origin: `http://127.0.0.1:${port + 1}` })).status, 403);
      assert.equal((await post({ origin: "null" })).status, 403);
      assert.equal((await post({ "sec-fetch-site": "cross-site" })).status, 403);
      assert.equal(await gateStatus(client, film), "pending");

      const own = await post({
        origin: `http://127.0.0.1:${port}`,
        "sec-fetch-site": "same-origin",
      });
      assert.equal(own.status, 200);
      assert.equal(await gateStatus(client, film), "decided");
    }));

  // What headless Chromium (chrome-headless-shell 1260) sends on a POST to the decide URL, observed
  // over CDP against a real engine; the tests below replay these headers:
  //   page's own form, referrer-policy same-origin  Origin: the page's own  same-origin
  //                                                 Referer: the page URL (same origin only)
  //   page's own form, referrer-policy no-referrer  Origin: null            same-origin
  //   form from another 127.0.0.1 port              Origin: that port's     same-site
  //     with no-referrer, or after its 307/308      Origin: null            same-site
  //   form from localhost:<other port>              Origin: real or null    cross-site
  //   sandboxed iframe or data: frame (any route)   Origin: null            cross-site
  //   fetch no-cors or sendBeacon from another port Origin: that port's     same-site
  // No route from another origin produced same-origin, so null passes only with same-origin.
  test("the page's own decision, sent with its real origin, is accepted", () =>
    withOpenGate(async ({ client, film, url, port }) => {
      const page = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`);
      assert.equal(page.headers.get("referrer-policy"), "same-origin");
      const own = `http://127.0.0.1:${port}`;
      const r = await approve(url, port, {
        origin: own,
        referer: `${own}${url.pathname}${url.search}`,
        "sec-fetch-site": "same-origin",
        ...NAVIGATE,
      });
      assert.equal(r.status, 200);
      assert.equal(await gateStatus(client, film), "decided");
    }));

  test("a null origin is accepted only when Sec-Fetch-Site says same-origin", () =>
    withOpenGate(async ({ client, film, url, port }) => {
      const post = (site: string) =>
        approve(url, port, { origin: "null", "sec-fetch-site": site, ...NAVIGATE });

      for (const site of ["cross-site", "same-site", "none"]) {
        assert.equal((await post(site)).status, 403, site);
      }
      assert.equal(await gateStatus(client, film), "pending");

      assert.equal((await post("same-origin")).status, 200);
      assert.equal(await gateStatus(client, film), "decided");
    }));

  test("a real loopback origin without Sec-Fetch-Site is accepted", () =>
    withOpenGate(async ({ client, film, url, port }) => {
      const r = await approve(url, port, { origin: `http://127.0.0.1:${port}` });
      assert.equal(r.status, 200);
      assert.equal(await gateStatus(client, film), "decided");
    }));

  test("an oversized body is refused without being taken in, with or without the token", () =>
    withOpenGate(async ({ home, client, film, url, port }) => {
      const decide = `${url.pathname}/decide`;
      const big = 4 * 1024 * 1024;
      for (const body of [{ chunked: big }, "a".repeat(big)]) {
        const tokenless = await raw({ port, method: "POST", path: decide, headers: FORM, body });
        assert.ok([403, 413, -1].includes(tokenless.status), `tokenless: ${tokenless.status}`);
      }
      const note = `verdict=approve&note=${"a".repeat(128 * 1024)}`;
      const withToken = await raw({
        port,
        method: "POST",
        path: `${decide}${url.search}`,
        headers: FORM,
        body: note,
      });
      assert.ok([413, -1].includes(withToken.status), `with the token: ${withToken.status}`);

      const api = await raw({
        socketPath: enginePaths(home).socket,
        method: "POST",
        path: "/v0/status",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ film: "a".repeat(2 * 1024 * 1024) }),
      });
      assert.ok([413, -1].includes(api.status), `api: ${api.status}`);

      assert.equal(await gateStatus(client, film), "pending");
      assert.equal((await client.info()).protocol, 0);
    }));

  test("a film path names a registered folder only through its real path", () =>
    withHome(async ({ root, home, film }) => {
      symlinkSync("/etc", join(film, "escape"));
      mkdirSync(join(film, "sub"));
      symlinkSync(film, join(film, "self"));
      const outside = join(root, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "film.json"), JSON.stringify({ id: "outside" }));
      symlinkSync(outside, join(film, "out"));
      const client = await reach({ home });

      const cases: [string, string][] = [
        [`${film}/escape`, "not_found"],
        [`${film}/sub`, "not_found"],
        [`${film}/out`, "not_found"],
        [`${film}%2f..`, "not_found"],
        [`file://${film}`, "not_found"],
        [`${film}/self`, "ok"],
        [`${film}/`, "ok"],
        [`${film}/sub/..`, "ok"],
      ];
      for (const [path, want] of cases) {
        const got = await client.next({ film: path }).then(
          () => "ok",
          (e) => (e instanceof EngineError ? e.body.error : String(e)),
        );
        assert.equal(got, want, path);
      }
      await assert.rejects(client.gateWait({ gate_id: "outside.research", maxMs: 1 }), (e) => {
        assert.ok(e instanceof EngineError);
        assert.equal(e.body.error, "not_found");
        return true;
      });
    }));
});

/** The text of `path` of the film, its folders made. */
function put(film: string, path: string, text: string | Uint8Array) {
  mkdirSync(join(film, path, ".."), { recursive: true });
  writeFileSync(join(film, path), text);
}

/**
 * An engine with one gate open over the files `files` puts in the film, its one stage expecting
 * `expects` and offering `options`. In lab mode, so a submit takes the files as they are.
 */
function withPage(
  stage: string,
  expects: string[],
  files: (film: string, root: string) => void,
  fn: (g: {
    film: string;
    client: EngineClient;
    url: URL;
    port: number;
    /** The page as it is now. */
    read: () => Promise<{ status: number; text: string }>;
    /** Posts the form with these fields. */
    post: (fields: Record<string, string>) => Promise<{ status: number; text: string }>;
  }) => Promise<void>,
  options?: { id: string; line: string }[],
) {
  return withHome(async ({ home, film, root }) => {
    const one = { id: stage, gate: stage, agent: "a", skill: "s", refs: [], allowedJobs: [] };
    writeRegistry(
      [{ dir: film, definition: { mode: "lab", stages: [{ ...one, expects }] } }],
      home,
    );
    files(film, root);
    const client = await reach({ home });
    await client.submit({ film, step: stage, ...(options ? { options } : {}) });
    const url = new URL((await client.gateOpen({ film, stage })).url);
    const port = Number(url.port);
    const read = () => raw({ port, method: "GET", path: `${url.pathname}${url.search}` });
    const post = (fields: Record<string, string>) =>
      raw({
        port,
        method: "POST",
        path: `${url.pathname}/decide${url.search}`,
        headers: FORM,
        body: new URLSearchParams(fields).toString(),
      });
    await fn({ film, client, url, port, read, post });
  });
}

/** The round the page's form carries. */
const seenOn = (page: string) => /name="seen" value="([^"]+)"/.exec(page)?.[1] ?? "";
/** The page's words: entities read, and where a research path may wrap left out. */
const unescaped = (page: string) =>
  page
    .replace(/<wbr>| class="path"/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

describe("the gate page's submission", () => {
  test("shows the files and the film folder, and names nothing outside the film", () =>
    withPage(
      "research",
      ["research/"],
      (film, root) => {
        put(film, "research/notes.md", "what was found");
        put(film, "research/shot one#1.png", PNG);
        put(root, "outside/SECRET-NAME.txt", "SECRET-TEXT");
        symlinkSync(join(root, "outside/SECRET-NAME.txt"), join(film, "research/leak.txt"));
        symlinkSync(join(root, "outside"), join(film, "research/leak-folder"));
      },
      async ({ film, url, port, read }) => {
        const page = await read();
        assert.equal(page.status, 200);
        const shown = unescaped(page.text);
        assert.ok(shown.includes(film), "the film folder");
        assert.ok(shown.includes("research/notes.md") && shown.includes("what was found"));
        for (const word of ["SECRET", "leak"]) assert.equal(shown.includes(word), false, word);

        const src = /<img[^>]* src="([^"]+)"/.exec(page.text)?.[1] ?? "";
        assert.match(src, /^\/room\/v0\/media\/toy\/research\/shot%20one%231\.png\?token=/);
        // As a browser asks for a picture of its own page: no Origin, same-origin.
        const headers = { "sec-fetch-site": "same-origin" };
        const picture = await raw({ port, method: "GET", path: unescaped(src), headers });
        assert.equal(picture.status, 200);
        assert.equal(picture.text, PNG.toString("utf8"));
        const other = await raw({
          port,
          method: "GET",
          path: unescaped(src),
          headers: { "sec-fetch-site": "cross-site" },
        });
        assert.equal(other.status, 403);
        const leak = `/room/v0/media/toy/research/leak.txt${url.search}`;
        assert.equal((await raw({ port, method: "GET", path: leak })).status, 404);

        const served = await fetch(url);
        const policy = served.headers.get("content-security-policy") ?? "";
        assert.match(policy, /default-src 'none'/);
        assert.match(policy, /img-src 'self' data:; media-src 'self';/);
        assert.equal(policy.includes("script"), false);
        assert.match(page.text, /<link rel="icon" type="image\/svg\+xml" href="data:image/);
      },
    ));

  test("a film's text is never markup, and a character that reorders it is spelled out", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        put(film, 'research/"><script>x.md', "</pre><form action=//evil><script>x</script>");
        put(film, "research/b.txt", "a\u202eb");
      },
      async ({ read, post }) => {
        const first = await read();
        const refused = await post({
          seen: seenOn(first.text),
          verdict: "approve",
          note: "</textarea><script>y</script>",
        });
        for (const { text } of [first, refused]) {
          assert.equal(text.includes("<script"), false);
          assert.equal(text.match(/<form /g)?.length, 1);
          assert.equal(text.includes("\u202e"), false);
          assert.match(text, /a\[U\+202E\]b/);
        }
      },
      [{ id: "a", line: '"><script>z</script>' }],
    ));

  test("an approval takes a pick, shows the critic's flag and records the pick", () =>
    withPage(
      "concept",
      ["concept.json"],
      (film) => {
        const critic = { by: "critic", failed: [{ question: "bar", why: "a slide would do" }] };
        const option = (id: string) => ({
          ...Object.fromEntries(
            ["tension", "carrier", "grammar", "music", "technique", "medium", "bar"]
              .concat("limits", "drivenBy")
              .map((field) => [field, "x"]),
          ),
          id,
          sentence: `idea ${id}`,
          material: [],
          ...(id === "b" ? { critic } : {}),
        });
        put(film, "concept.json", JSON.stringify({ options: ["a", "b"].map(option) }));
      },
      async ({ film, read, post }) => {
        const page = await read();
        assert.match(unescaped(page.text), /Flagged, bar:<\/strong> a slide would do/);
        assert.match(unescaped(page.text), /No critic's word on this option\./);
        assert.match(
          page.text,
          /<input type="radio" name="pick" value="b" autocomplete="off" required>/,
        );
        const seen = seenOn(page.text);

        const bare = await post({ seen, verdict: "approve" });
        assert.equal(bare.status, 422);
        assert.match(bare.text, /Pick an option to approve\./);
        assert.equal((await post({ seen, verdict: "approve", pick: "c" })).status, 422);
        assert.equal((await post({ seen, verdict: "changes", note: " " })).status, 422);

        const sent = await post({ seen, verdict: "approve", pick: "b" });
        assert.equal(sent.status, 200);
        assert.match(sent.text, /Picked/);
        const file = JSON.parse(readFileSync(join(film, "decisions/concept.json"), "utf8"));
        assert.deepEqual(
          file.decisions.map((d: { pick: string }) => d.pick),
          ["b"],
        );
      },
      [
        { id: "a", line: "idea a" },
        { id: "b", line: "idea b" },
      ],
    ));

  test("a decision made on an older page is refused and its words are kept", () =>
    withPage(
      "research",
      ["research/"],
      (film) => put(film, "research/subject.md", "first"),
      async ({ film, client, read, post }) => {
        const seen = seenOn((await read()).text);
        writeFileSync(join(film, "research/subject.md"), "rewritten since");
        const late = await post({ seen, verdict: "approve", note: "good as it was" });
        assert.equal(late.status, 409);
        assert.match(late.text, /changed since it was shown/);
        assert.match(late.text, /earlier version, not sent<\/h3><p class="pre">good as it was/);
        assert.equal(await gateStatus(client, film), "pending");
        // Looking again does not make it what was submitted: the step is asked again.
        const again = await post({ seen: seenOn(late.text), verdict: "approve" });
        assert.equal(again.status, 409);
        assert.match(again.text, /research\/subject\.md changed since research was submitted/);
        assert.match(again.text, /being made again/);
        assert.equal(await gateStatus(client, film), "pending");
      },
    ));

  test("a change behind the pictures refuses a decision, and says to load the page again", () =>
    withPage(
      "beat",
      ["beats/"],
      (film) => {
        put(film, "beats/b1/beat.json", "{}");
        put(film, "beats/b1/assets/plate.png", "first");
      },
      async ({ film, client, read, post }) => {
        const first = await read();
        assert.equal(unescaped(first.text).includes("plate.png"), false);
        const seen = seenOn(first.text);
        writeFileSync(join(film, "beats/b1/assets/plate.png"), "other");
        const late = await post({ seen, verdict: "approve", note: "good as it was" });
        assert.equal(late.status, 409);
        assert.match(late.text, /Something behind the pictures changed.*Load the page again/);
        assert.equal(await gateStatus(client, film), "pending");
        const again = await post({ seen: seenOn(late.text), verdict: "approve" });
        assert.equal(again.status, 200);
      },
    ));

  test("a film gate shows the finished film in every format and can be approved", () =>
    withPage(
      "film",
      ["film/renders/"],
      (film) => {
        put(film, "film/renders/toy-9x16.mp4", MP4);
        put(film, "film/renders/toy-16x9.mp4", MP4);
        put(film, ".fv/sound/film/renders/toy-9x16/mix.wav", "parts");
      },
      async ({ film, client, read, post }) => {
        const page = await read();
        const shown = unescaped(page.text);
        assert.ok(shown.includes("film/renders/toy-9x16.mp4"));
        assert.ok(shown.includes("film/renders/toy-16x9.mp4"));
        assert.equal(shown.includes("mix.wav"), false);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
        assert.equal(await gateStatus(client, film), "decided");
      },
    ));

  test("what cannot be shown is ticked for, and a missing still holds approval", async () => {
    await withPage(
      "research",
      ["research/"],
      (film) => put(film, "research/data.bin", "\0"),
      async ({ read, post }) => {
        const seen = seenOn((await read()).text);
        assert.equal((await post({ seen, verdict: "approve" })).status, 422);
        assert.equal((await post({ seen, verdict: "approve", looked: "on" })).status, 200);
      },
    );
    await withPage(
      "styleframes",
      ["styleframes/"],
      (film) => {
        put(film, "film.json", JSON.stringify({ id: "toy", formats: { "9x16": {} } }));
        const moments = [{ id: "m1", beat: "film", t: 0, why: "the door" }];
        put(film, "styleframes/plan.json", JSON.stringify({ moments }));
      },
      async ({ client, film, read, post }) => {
        const page = await read();
        assert.match(page.text, /1 planned still was not submitted\./);
        assert.match(page.text, /class="primary"[^>]* disabled>Approve/);
        const sent = await post({ seen: seenOn(page.text), verdict: "approve" });
        assert.equal(sent.status, 422);
        assert.equal(await gateStatus(client, film), "pending");
      },
    );
  });
});

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))),
  );
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, body = "") => bytes(u32(8 + body.length), type, body);

/** The least of each kind that the page takes as all there. */
const PNG = bytes("\x89PNG\r\n\x1a\n", u32(0), "IEND", [0xae, 0x42, 0x60, 0x82]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2], "scan", [0xff, 0xd9]);
const WEBP = bytes("RIFF", [12, 0, 0, 0], "WEBPVP8 ", [0, 0, 0, 0]);
const MP4 = Buffer.concat([box("ftyp", "isom"), box("moov", "index"), box("mdat", "frames")]);

const MP3 = bytes("ID3", [3, 0, 0, 0, 0, 0, 4], "name", [0xff, 0xfb, 0x90, 0]);
const GIF = bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0], ";");
const SVG = bytes('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n<!-- made -->');
const WEBM = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x81, 0], [0x18, 0x53, 0x80, 0x67, 0x82, 0, 0]);

const disabled = /class="primary"[^>]* disabled>Approve/;

describe("the gate page holds what is broken or unsure", () => {
  const broken: [string, Buffer, RegExp][] = [
    ["empty.png", Buffer.alloc(0), /is empty/],
    ["page.png", bytes("<!doctype html><h1>504</h1>"), /is not a picture, sound or video/],
    ["cut.png", PNG.subarray(0, PNG.length - 6), /is not all there/],
    ["cut.jpg", JPEG.subarray(0, JPEG.length - 3), /is not all there/],
    ["thumb.jpg", bytes([...JPEG], "after", [0xff, 0xd9]).subarray(0, 14), /is not all there/],
    ["cut.webp", WEBP.subarray(0, WEBP.length - 2), /is not all there/],
    ["cut.mp4", MP4.subarray(0, MP4.length - 3), /is not all there/],
    ["half.mov", Buffer.concat([box("ftyp", "qt  "), box("mdat", "frames")]), /is not all there/],
    ["zeros.wav", Buffer.alloc(64), /is not a picture, sound or video/],
    ["cut.mp3", MP3.subarray(0, 12), /is not all there/],
    ["cut.gif", GIF.subarray(0, GIF.length - 1), /is not all there/],
    ["cut.svg", SVG.subarray(0, SVG.indexOf("</svg>")), /is not all there/],
    ["cut.webm", WEBM.subarray(0, WEBM.length - 1), /is not all there/],
    [
      "s3.svg",
      bytes('<?xml version="1.0"?><Error><Code>NoSuchKey</Code></Error>'),
      /is not a picture, sound or video/,
    ],
    ["error.png", bytes('{"error":1}'), /is not a picture, sound or video/],
    [
      "pointer.png",
      bytes("version https://git-lfs.github.com/spec/v1\nsize 1\n"),
      /is not a picture, sound or video/,
    ],
    ["said.mp4", bytes("Access denied.\n"), /is not a picture, sound or video/],
    ["holes.svg", bytes("<svg><rect", Array(100_000).fill(0)), /is not all there/],
    // Zeros where chunks were, and the end still in place.
    [
      "damaged.png",
      bytes([...PNG.subarray(0, 8)], Array(100).fill(0), [...PNG.subarray(8)]),
      /is not all there/,
    ],
  ];
  const whole: [string, Buffer][] = [
    ["ok.png", PNG],
    ["ok.jpg", JPEG],
    ["ok.webp", WEBP],
    ["ok.mp4", MP4],
    ["ok.mp3", MP3],
    ["ok.gif", GIF],
    ["ok.svg", SVG],
    ["ok.webm", WEBM],
    ["trailing.png", Buffer.concat([PNG, bytes("extra")])],
  ];

  test("a broken or half-written picture, video or sound is named and not approved", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        for (const [name, body] of [...broken, ...whole]) put(film, `research/${name}`, body);
      },
      async ({ client, film, read, post }) => {
        const page = await read();
        const shown = unescaped(page.text);
        for (const [name, , why] of broken) {
          assert.match(shown, new RegExp(`research/${name} ${why.source}`), name);
          assert.match(shown, new RegExp(`research/${name} [^<]*then reload this page`), name);
        }
        for (const [name] of whole) {
          assert.equal(shown.includes(`research/${name} is `), false, name);
        }
        assert.match(
          shown,
          /Look at each picture, play each video and listen to each sound before approving\./,
        );
        assert.match(page.text, disabled);
        const seen = seenOn(page.text);
        const sent = await post({ seen, verdict: "approve", looked: "on" });
        assert.equal(sent.status, 422);
        assert.equal(await gateStatus(client, film), "pending");
        assert.equal((await post({ seen, verdict: "changes", note: "render again" })).status, 200);
      },
    ));

  test("whole files hold nothing back", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        for (const [name, body] of whole) put(film, `research/${name}`, body);
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
      },
    ));

  test("a still cut short is named, not counted as never submitted", () =>
    withPage(
      "styleframes",
      ["styleframes/"],
      (film) => {
        const formats = { "9x16": {}, "16x9": {} };
        put(film, "film.json", JSON.stringify({ id: "toy", formats }));
        const moments = [{ id: "m1", beat: "film", t: 0, why: "the door" }];
        put(film, "styleframes/plan.json", JSON.stringify({ moments }));
        const header = bytes(u32(13), "IHDR", u32(9), u32(16), [8, 2, 0, 0, 0], u32(0));
        put(film, "styleframes/m1/9x16.png", bytes([...PNG.subarray(0, 8)], [...header]));
        put(film, "styleframes/m1/16x9.png", "");
      },
      async ({ client, film, read, post }) => {
        const page = await read();
        const shown = unescaped(page.text);
        assert.match(shown, /styleframes\/m1\/9x16\.png is not all there/);
        assert.match(shown, /styleframes\/m1\/16x9\.png is empty/);
        assert.equal(shown.includes("not submitted"), false);
        assert.equal(shown.includes("not part of the approval"), false);
        const sent = await post({ seen: seenOn(page.text), verdict: "approve" });
        assert.equal(sent.status, 422);
        assert.equal(await gateStatus(client, film), "pending");
      },
    ));

  test("documents up to the board's limit are shown, whatever they add up to", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        put(film, "research/measure.json", "a".repeat(300_000));
        for (let i = 0; i < 6; i++) put(film, `research/beat${i}.html`, "b".repeat(200_000));
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        assert.equal(page.text.includes('name="looked"'), false);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
      },
    ));

  test("a document the page cannot show whole is opened and ticked", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        put(film, "research/over.md", "a".repeat(2_000_001));
        for (let i = 0; i < 5; i++) put(film, `research/big${i}.json`, "b".repeat(1_900_000));
      },
      async ({ client, film, read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        const shown = unescaped(page.text);
        assert.match(shown, /Open it from the film folder, then tick the box/);
        // The one over the limit and the one past the page's total; the others are on the page.
        assert.match(
          shown,
          /listened:<code>research\/over\.md<\/code><code>research\/big3\.json<\/code><code>research\/big4\.json<\/code></,
        );
        assert.ok(page.text.length < 12_000_000, `${page.text.length}`);
        const seen = seenOn(page.text);
        assert.equal((await post({ seen, verdict: "approve" })).status, 422);
        assert.equal(await gateStatus(client, film), "pending");
        assert.equal((await post({ seen, verdict: "approve", looked: "on" })).status, 200);
      },
    ));

  const tail = bytes("x".repeat(100_000));
  const good: [string, Buffer][] = [
    ["png-named.jpg", PNG],
    ["jpg-named.png", JPEG],
    ["webp-named.jpg", WEBP],
    ["gif-named.png", GIF],
    ["mp4-named.mov", MP4],
    ["motion.jpg", Buffer.concat([JPEG, MP4, tail])],
    ["zeros-after.jpg", Buffer.concat([JPEG, Buffer.alloc(100_000)])],
    ["zero-after.gif", Buffer.concat([GIF, Buffer.alloc(1)])],
    ["newline-after.gif", Buffer.concat([GIF, bytes("\n")])],
    ["styp-first.mp4", Buffer.concat([box("styp", "msdh"), MP4])],
    ["zeros-first.mp3", Buffer.concat([Buffer.alloc(64), Buffer.from([0xff, 0xfb, 0x90, 0])])],
    ["utf16.svg", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(String(SVG), "utf16le")])],
  ];

  test("a whole file is not called broken for its name or for what follows its end", () =>
    withPage(
      "research",
      ["research/"],
      (film) => {
        for (const [name, body] of good) put(film, `research/${name}`, body);
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        assert.equal(page.text.includes('name="looked"'), false);
        assert.match(page.text, /listen to each sound before approving\./);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
      },
    ));

  test("what the page is not sure of is ticked, not held", () => {
    const unsure: [string, Buffer][] = [
      ["streamed.wav", bytes("RIFF", [255, 255, 255, 255], "WAVEdata")],
      // The length SoX states when it writes into a pipe.
      ["piped.wav", bytes("RIFF", [0x24, 0xf0, 0xff, 0x7f], "WAVEdata")],
      // More chunks than are walked.
      [
        "crumbs.png",
        Buffer.concat([
          PNG.subarray(0, 8),
          ...Array<Buffer>(20_001).fill(bytes(u32(0), "IDAT", u32(0))),
          PNG.subarray(8),
        ]),
      ],
      ["vector.png", SVG],
      ["picture.svg", PNG],
      ["film.png", MP4],
      ["photo.jpg", box("ftyp", "heic")],
      ["scan.png", bytes("II*\0", "tiff")],
      // Media the page has no pattern for.
      ["favicon.png", bytes([0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0], "pixels")],
      ["bw64.wav", bytes("BW64", [255, 255, 255, 255], "WAVEds64", [28, 0, 0, 0])],
      ["tagged.mp3", bytes("APETAGEX", Array(24).fill(0), [0xff, 0xfb, 0x90, 0])],
      ["newline.mp3", bytes("\r\n", [...MP3])],
      ["stream.mp4", bytes([0x47, 0x40, 0, 0x10, 0, 0, 0xb0, 0x0d], "packet")],
      ["flash.mp4", bytes("FLV", [1, 5, 0, 0, 0, 9, 0, 0, 0, 0])],
      ["jxl.png", bytes([0, 0, 0, 12], "JXL \r\n\x87\n", Array(40).fill(0))],
      ["nul.svg", bytes([...SVG], [0])],
      ["long-nul.svg", bytes("<svg>", "<g/>".repeat(30_000), "</svg>\n", [0, 0])],
    ];
    return withPage(
      "research",
      ["research/"],
      (film) => {
        for (const [name, body] of unsure) put(film, `research/${name}`, body);
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        for (const [name] of unsure) {
          assert.ok(unescaped(page.text).includes(`<code>research/${name}</code>`), name);
        }
        // The tick's words fit a sound as well as a picture.
        assert.match(unescaped(page.text), /from the film folder and looked or listened:<code>/);
        const seen = seenOn(page.text);
        assert.equal((await post({ seen, verdict: "approve" })).status, 422);
        assert.equal((await post({ seen, verdict: "approve", looked: "on" })).status, 200);
      },
    );
  });

  test("a planned still that is whole under the wrong kind of name is shown, not missed", () =>
    withPage(
      "styleframes",
      ["styleframes/"],
      (film) => {
        put(film, "film.json", JSON.stringify({ id: "toy", formats: { "9x16": {} } }));
        const moments = [{ id: "m1", beat: "film", t: 0, why: "the door" }];
        put(film, "styleframes/plan.json", JSON.stringify({ moments }));
        put(film, "styleframes/m1/9x16.png", JPEG);
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        assert.match(page.text, /alt="Still m1, 9x16, full size"/);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
      },
    ));

  test("whole stills past the budget for walking them ask for no tick", () =>
    withPage(
      "styleframes",
      ["styleframes/"],
      (film) => {
        const formats = { "9x16": {}, "16x9": {}, "1x1": {} };
        put(film, "film.json", JSON.stringify({ id: "toy", formats }));
        const moments = Array.from({ length: 12 }, (_, i) => ({
          id: `m${i}`,
          beat: "film",
          t: i,
          why: "the door",
        }));
        put(film, "styleframes/plan.json", JSON.stringify({ moments }));
        // 2.5 MB in the small chunks a headless browser writes: 90 MB to walk, all 36.
        const chunk = bytes(u32(4096), "IDAT", Array(4100).fill(0));
        const header = bytes(u32(13), "IHDR", u32(9), u32(16), [8, 2, 0, 0, 0], u32(0));
        const still = Buffer.concat([
          PNG.subarray(0, 8),
          header,
          ...Array<Buffer>(610).fill(chunk),
          PNG.subarray(8),
        ]);
        for (const { id } of moments) {
          for (const format of Object.keys(formats)) {
            put(film, `styleframes/${id}/${format}.png`, still);
          }
        }
      },
      async ({ read, post }) => {
        const page = await read();
        assert.doesNotMatch(page.text, disabled);
        assert.equal(page.text.includes('name="looked"'), false);
        assert.equal((await post({ seen: seenOn(page.text), verdict: "approve" })).status, 200);
      },
    ));

  const PAGE = join(import.meta.dirname, "../../src/api/page.ts");
  // Each repeats one opening that a pattern could search the rest of the file from.
  const hostile = ["<!--", "-->", "<!---->", "<svg ", "</svg", "<", "< ", "<a:"].map((unit) =>
    `<svg>${unit.repeat(Math.ceil(65_000 / unit.length))}`.slice(0, 65_200),
  );

  test("hostile SVGs, one or five hundred, are read in one pass", async () => {
    // One of each kind; then 500 of the kind the replaced pattern was slow on.
    for (const units of [hostile, Array<string>(500).fill(hostile[0] ?? "")]) {
      await withPage(
        "research",
        ["research/"],
        (film) => {
          // Each file differs, so no engine can answer one from another.
          for (const [i, body] of units.entries()) put(film, `research/e${i}.svg`, `${body}${i}`);
        },
        async ({ read, film }) => {
          assert.equal((await read()).status, 200);
          if (units !== hostile) return;
          // What the page asks of each file, so often that a pattern which searches the rest of the
          // file again from each opening does not end.
          const paths = units.map((_, i) => `research/e${i}.svg`);
          const code = `const { isWhole } = await import(${JSON.stringify(PAGE)});
            const { film, paths } = JSON.parse(process.env.INPUT);
            for (let i = 0; i < 4_000; i++) for (const path of paths) isWhole(film, path);
            process.stdout.write("read");`;
          assert.equal(apart(code, { film, paths }), "read");
        },
      );
    }
  });

  test("a decision sent without the round it was read in is refused", () =>
    withPage(
      "research",
      ["research/"],
      (film) => put(film, "research/subject.md", "x"),
      async ({ client, film, post }) => {
        assert.equal((await post({ verdict: "approve" })).status, 409);
        assert.equal((await post({ verdict: "changes", note: "no" })).status, 409);
        assert.equal(await gateStatus(client, film), "pending");
      },
    ));

  test("a decision sent again shows the decision, never that nothing was decided", () =>
    withPage(
      "research",
      ["research/"],
      (film) => put(film, "research/subject.md", "x"),
      async ({ read, post }) => {
        const form = { seen: seenOn((await read()).text), verdict: "approve", note: "good" };
        // Two at once, as a double click sends them, then a reload.
        const answers = await Promise.all([post(form), post(form)]);
        for (const answer of [...answers, await post(form)]) {
          assert.equal(answer.status, 200);
          assert.match(answer.text, /Approved/);
          assert.equal(answer.text.includes("Not decided"), false);
          assert.equal(answer.text.includes("already decided"), false);
        }
        const other = await post({ ...form, verdict: "changes", note: "too late" });
        assert.equal(other.status, 409);
        assert.match(other.text, /already decided\. What was sent just now was not recorded/);
        assert.match(other.text, /<p class="pre">too late/);
        assert.equal(other.text.includes("Not decided"), false);
      },
    ));

  test("before anything is sent, the page says what a restart or Back would lose", () =>
    withPage(
      "research",
      ["research/"],
      (film) => put(film, "research/subject.md", "x"),
      async ({ url, port, read }) => {
        const { text } = await read();
        assert.match(text, /Your note is kept only once it is sent\./);
        // Nothing but the note may come back from the browser's history.
        assert.doesNotMatch(text, /<(form|textarea)[^>]* autocomplete=/);
        assert.match(text, /name="seen" value="[^"]+" autocomplete="off"/);
        assert.match(text, /ask your agent for a new link/);
        const old = await raw({ port, method: "GET", path: `${url.pathname}?token=old` });
        assert.equal(old.status, 403);
        assert.match(old.text, /ask your agent for a new link/);
      },
    ));
});
