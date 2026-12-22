/**
 * The engine's security surface against a real engine (the verifier's T6 probe, kept as tests):
 * private files, the gate page's token, Host and Origin checks, body caps, and film paths that
 * resolve only to registered folders.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { serve } from "../../src/api/index.ts";
import { runtimeListen } from "../../src/api/transport/index.ts";
import { connect, type EngineClient, EngineError, enginePaths } from "../../src/client/index.ts";
import { readLock, stopEngine, withHome } from "./helpers.ts";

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
    socket.setTimeout(3_000, () => socket.destroy());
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
    const client = await connect({ home });
    await client.submit({ film, step: "research" });
    const url = new URL((await client.gateOpen({ film, stage: "research" })).url);
    await fn({ home, film, root, client, url, port: Number(url.port) });
  });
}

/** Puts a folder that is not empty where `file` is, so that removing it as a file fails. */
function blockRemoval(file: string) {
  rmSync(file, { force: true });
  mkdirSync(join(file, "kept"), { recursive: true });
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
      rmSync(enginePaths(home).lock, { recursive: true, force: true });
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
function startBlocking(home: string) {
  const engine = spawn(process.execPath, [MAIN, "serve"], {
    cwd: home,
    env: { ...process.env, FRAMEVISE_HOME: home },
    stdio: "ignore",
  });
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 20_000;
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
        second ??= startBlocking(home);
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

/** Posts the page's Approve with exactly these headers on top of the form's. */
function approve(url: URL, port: number, headers: Record<string, string>) {
  return raw({
    port,
    method: "POST",
    path: `${url.pathname}/decide${url.search}`,
    headers: { ...FORM, ...headers },
    body: "verdict=approve",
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
    test(`stop keeps the lock while the ${name} is still there`, () =>
      withInProcessHome(async (home) => {
        const paths = enginePaths(home);
        const engine = await serve({ home, log: () => {} });
        blockRemoval(paths[name]);
        await assert.rejects(engine.stop());
        assert.equal(existsSync(paths.lock), true);
      }));

    test(`a failed start keeps the lock while the ${name} is still there`, () =>
      withInProcessHome(async (home) => {
        const paths = enginePaths(home);
        const failed = serve({
          home,
          log: () => {},
          listen: async (options, handler) => {
            if (!("unix" in options)) return runtimeListen(options, handler);
            writeFileSync(paths.lock, "{}");
            blockRemoval(paths[name]);
            throw new Error("no socket");
          },
        });
        await assert.rejects(failed, /no socket/);
        assert.equal(existsSync(paths.lock), true);
      }));
  }

  test("a start right after a stop works", () =>
    withInProcessHome(async (home) => {
      const first = await serve({ home, log: () => {} });
      await first.stop();
      const second = await serve({ home, log: () => {} });
      try {
        const client = await connect({ home, autostart: false });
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
    test(name, { timeout: 30_000 }, () =>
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
          const client = await connect({ home, autostart: false });
          assert.equal((await client.info()).pid, second.pid);
        } finally {
          const second = release.second();
          if (second && second.exitCode === null) {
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
      const post = (headers: Record<string, string>) =>
        raw({
          port,
          method: "POST",
          path,
          headers: { ...FORM, ...headers },
          body: "verdict=changes",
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
      const client = await connect({ home });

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
