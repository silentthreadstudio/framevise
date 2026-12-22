/**
 * What the film's server is handed of a request: never the take's secret, which the browser sends
 * the gate in `proxy-authorization`. The browser tests are skipped when the browser is missing.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, type TestContext, test } from "node:test";
import { chromium } from "playwright-core";
import { INSTALL_HINT } from "../src/capture.ts";
import { type Gate, openGate } from "../src/gate.ts";
import { ORIGIN, serve } from "../src/site.ts";

const skip = await chromium.launch().then(
  (browser) => browser.close().then(() => false as const),
  (error) => {
    if (String(error).includes("Executable doesn't exist")) return INSTALL_HINT;
    throw error;
  },
);

const scratch = mkdtempSync(join(tmpdir(), "capture-gate-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

type Headers = [string, string][];

const basic = (gate: Gate) =>
  Buffer.from(`${gate.proxy.username}:${gate.proxy.password}`).toString("base64");

function withoutSecret(headers: Headers, gate: Gate, from: string) {
  const proxy = headers.filter(([name]) => name.toLowerCase().startsWith("proxy-"));
  assert.deepEqual(proxy, [], `${from}: proxy headers reached the handler`);
  const all = JSON.stringify(headers);
  assert.ok(!all.includes(basic(gate)) && !all.includes(gate.proxy.password), from);
}

/** Sends `head` to the gate's port as written and gives the status of the answer. */
function send(gate: Gate, head: string[]): Promise<number> {
  const { port } = new URL(gate.proxy.server);
  return new Promise((done, fail) => {
    const socket = connect(Number(port), "127.0.0.1", () =>
      socket.write(`${head.join("\r\n")}\r\n\r\n`),
    );
    socket.on("error", fail);
    socket.once("data", (data) => {
      socket.destroy();
      done(Number(data.toString().split(" ")[1]));
    });
  });
}

/** A gate whose answers are only a note of the headers it was asked with. */
async function recording(t: TestContext) {
  const gate = await openGate();
  t.after(() => gate.close());
  const seen: Headers[] = [];
  gate.answerWith(async (request) => {
    seen.push([...request.headers]);
    return { status: 200, headers: {}, body: "" };
  });
  return { gate, seen };
}

describe("a request written to the gate's port", () => {
  const line = `GET ${ORIGIN}/x HTTP/1.1`;
  const host = "Host: capture.localhost";

  for (const [name, more] of [
    ["in odd case", (auth: string) => [`pRoXy-AuThOrIzAtIoN: ${auth}`]],
    [
      "with the secret sent twice",
      (auth: string) => [`Proxy-Authorization: ${auth}`, `proxy-authorization: ${auth}`],
    ],
    [
      "with other proxy headers",
      (auth: string) => [
        `Proxy-Authorization: ${auth}`,
        "Proxy-Connection: keep-alive",
        `PROXY-COPY: ${auth}`,
        `Proxy-Copy: ${auth}`,
      ],
    ],
    [
      "that asks for an upgrade",
      (auth: string) => [
        `Proxy-Authorization: ${auth}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
      ],
    ],
  ] as const) {
    test(`${name} reaches the handler without them`, async (t) => {
      const { gate, seen } = await recording(t);
      const auth = `Basic ${basic(gate)}`;
      assert.equal(await send(gate, [line, host, "X-Kept: yes", ...more(auth)]), 200);
      assert.equal(seen.length, 1);
      const [headers = []] = seen;
      withoutSecret(headers, gate, name);
      assert.ok(headers.some(([n, v]) => n === "x-kept" && v === "yes"));
    });
  }

  test("that asks for a tunnel never reaches the handler", async (t) => {
    const { gate, seen } = await recording(t);
    const head = [
      "CONNECT capture.localhost:80 HTTP/1.1",
      host,
      `Proxy-Authorization: Basic ${basic(gate)}`,
    ];
    assert.equal(await send(gate, head), 403);
    assert.deepEqual(seen, []);
  });
});

test("the film's server is not handed the take's secret", { skip }, async (t) => {
  const app = join(scratch, "app");
  const log = join(scratch, "seen.jsonl");
  mkdirSync(app);
  writeFileSync(join(app, "index.html"), "<title>film</title>");
  writeFileSync(
    join(app, "server.mjs"),
    `import { appendFileSync } from "node:fs";
    export const fetch = (request) => {
      const path = new URL(request.url).pathname;
      const seen = { path, headers: [...request.headers] };
      appendFileSync(${JSON.stringify(log)}, JSON.stringify(seen) + "\\n");
      return path === "/go"
        ? new Response(null, { status: 302, headers: { location: "/hop" } })
        : new Response("ok");
    };`,
  );
  const ask = (path: string) => `fetch("${path}").then((r) => r.text())`;
  writeFileSync(join(app, "w.js"), `${ask("/worker")}.then(() => postMessage(0));`);
  writeFileSync(
    join(app, "s.js"),
    `onconnect = ({ ports }) => ${ask("/shared")}.then(() => ports[0].postMessage(0));`,
  );

  const gate = await openGate();
  const browser = await chromium.launch({ proxy: gate.proxy });
  t.after(async () => {
    await browser.close();
    gate.close();
  });
  const context = await browser.newContext();
  await gate.greet(context);
  const site = await serve(context, app, "index.html", gate, {
    onCall: () => undefined,
    onEnd: () => {},
    onSave: () => {},
  });
  t.after(() => site.close());
  const tab = await context.newPage();
  await tab.goto(`${ORIGIN}/`);
  await tab.evaluate(`(async () => {
    await ${ask("/direct")};
    await ${ask("/go")};
    await new Promise((done) => { new Worker("w.js").onmessage = done; });
    await new Promise((done) => { new SharedWorker("s.js").port.onmessage = done; });
  })()`);

  const seen = readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { path: string; headers: Headers });
  assert.deepEqual(
    seen.map((s) => s.path),
    ["/direct", "/go", "/hop", "/worker", "/shared"],
  );
  for (const { path, headers } of seen) withoutSecret(headers, gate, path);
});
