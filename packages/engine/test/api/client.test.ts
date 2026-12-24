/**
 * The client against a real engine process, autostarted on the runtime running the suite (Bun's
 * transport under bun test, the Node twin under node --test): from cold, shared by two clients,
 * and decided from the gate page while a client waits.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { describe } from "node:test";
import type { ApiError } from "@framevise/spec";
import {
  clientOn,
  connect,
  EngineError,
  EngineUnavailableError,
  enginePaths,
  writeRegistry,
} from "../../src/client/index.ts";
import { startMs, test } from "../helpers/spawning.ts";
import { toy } from "../process/toy.ts";
import { makeFilm, reach, readLock, SLUG, withHome } from "./helpers.ts";

const RESEARCH = `${SLUG}.research`;

/** Asserts `p` rejects with an `EngineError` whose body has `want`. */
async function refused(p: Promise<unknown>, want: Partial<ApiError>): Promise<ApiError> {
  let body: ApiError | undefined;
  await assert.rejects(p, (e) => {
    assert.ok(e instanceof EngineError, `expected an EngineError, got ${e}`);
    body = e.body;
    return true;
  });
  assert.ok(body);
  for (const [key, value] of Object.entries(want)) {
    assert.deepEqual(body[key as keyof ApiError], value, `refusal ${key}`);
  }
  return body;
}

/** Fetches the page `url` (GET), or posts the form `fields` to it. */
async function page(url: string, fields?: Record<string, string>) {
  const res = await fetch(url, {
    method: fields ? "POST" : "GET",
    ...(fields
      ? {
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(fields).toString(),
        }
      : {}),
  });
  return { status: res.status, text: await res.text() };
}

/** The decide form's action, resolved against the page it is on. */
function formAction(html: string, base: string): string {
  const action = /<form method="post" action="([^"]+)"/.exec(html)?.[1];
  assert.ok(action, "the page has no decide form");
  return new URL(action.replaceAll("&#38;", "&"), base).toString();
}

describe("engine client", () => {
  test("autostarts the engine from cold and answers its info", () =>
    withHome(async ({ home, film }) => {
      assert.equal(existsSync(enginePaths(home).socket), false);
      await assert.rejects(reach({ home, autostart: false }), EngineUnavailableError);

      const client = await reach({ home });
      const info = await client.info();
      assert.equal(info.protocol, 0);
      assert.equal(readLock(home)?.pid, info.pid);
      assert.notEqual(info.pid, process.pid);
      assert.equal((await client.next({ film }))?.step, "research");
    }));

  test("two clients started together reach one engine and see the same journal", () =>
    withHome(async ({ home, film }) => {
      const [a, b] = await Promise.all([reach({ home }), reach({ home })]);
      assert.equal((await a.info()).pid, (await b.info()).pid);
      // Only one client started an engine: its log holds that engine's ready line alone.
      const log = readFileSync(enginePaths(home).log, "utf8").trim().split("\n");
      assert.equal(log.length, 1, log.join("\n"));
      assert.equal(existsSync(enginePaths(home).starting), false);

      assert.deepEqual(await a.submit({ film, step: "research" }), {
        ok: true,
        gate: "research",
      });
      const opened = await a.gateOpen({ film, stage: "research" });
      assert.equal(opened.gate_id, RESEARCH);

      const seen = await b.status({ film });
      assert.equal(seen.film, SLUG);
      assert.equal(seen.mode, "film");
      assert.equal(seen.stage, "research");
      assert.deepEqual(seen.gates, [{ gate_id: RESEARCH, stage: "research", status: "pending" }]);

      const waiting = b.gateWait({ gate_id: RESEARCH, maxMs: startMs() });
      const decided = await a.gateDecide({ gate_id: RESEARCH, verdict: "approve", note: "good" });
      assert.deepEqual(await waiting, {
        status: "decided",
        decision: decided.decision,
        notes: [],
      });
      assert.equal((await b.next({ film }))?.step, "concept");
    }));

  test("a decision from the gate page reaches a waiting client", () =>
    withHome(async ({ home, film }) => {
      const client = await reach({ home });
      await client.submit({ film, step: "research" });
      const { url } = await client.gateOpen({ film, stage: "research" });
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/gate\/toy\.research\?token=/);

      const waiting = client.gateWait({ gate_id: RESEARCH, maxMs: startMs() });
      const shown = await page(url);
      assert.equal(shown.status, 200);
      assert.match(shown.text, /Waiting for your decision\./);

      const sent = await page(formAction(shown.text, url), {
        seen: /name="seen" value="([^"]+)"/.exec(shown.text)?.[1] ?? "",
        verdict: "changes",
        note: "tighten the <intro>",
      });
      assert.equal(sent.status, 200);
      assert.match(sent.text, /Decided: <b>changes<\/b>/);
      assert.match(sent.text, /tighten the &#60;intro&#62;/);

      const answer = await waiting;
      assert.equal(answer.status, "decided");
      assert.ok(answer.status === "decided");
      assert.equal(answer.decision.verdict, "changes");
      assert.equal(answer.decision.note, "tighten the <intro>");
    }));

  test("the gate page refuses a missing or wrong token and decides nothing", () =>
    withHome(async ({ home, film }) => {
      const client = await reach({ home });
      await client.submit({ film, step: "research" });
      const { url } = await client.gateOpen({ film, stage: "research" });
      const bare = new URL(url);
      bare.search = "";
      const wrong = new URL(url);
      wrong.searchParams.set("token", "x".repeat(43));

      assert.equal((await page(bare.toString())).status, 403);
      assert.equal((await page(wrong.toString())).status, 403);
      const action = new URL(`${bare.pathname}/decide`, bare);
      assert.equal((await page(action.toString(), { verdict: "approve" })).status, 403);
      wrong.pathname = action.pathname;
      assert.equal((await page(wrong.toString(), { verdict: "approve" })).status, 403);

      const { gates } = await client.status({ film });
      assert.deepEqual(gates, [{ gate_id: RESEARCH, stage: "research", status: "pending" }]);
    }));

  test("a film that is not a registered folder is not found, however it is spelled", () =>
    withHome(async ({ root, home, film }) => {
      const client = await reach({ home });
      const stranger = makeFilm(join(root, "films", "other"), "other");
      for (const path of [
        "../../etc",
        `${film}/../../etc`,
        `${film}/../../../../../../../../etc`,
        "/etc",
        "toy",
        stranger,
        `${film}\0`,
      ]) {
        await refused(client.next({ film: path }), { error: "not_found" });
        await refused(client.submit({ film: path, step: "research" }), { error: "not_found" });
      }
      await refused(client.gateWait({ gate_id: "other.research" }), { error: "not_found" });
      await refused(client.gateWait({ gate_id: "nodot" }), { error: "not_found" });

      const status = await client.status({ film });
      assert.equal(status.stage, "research");
      assert.deepEqual(status.gates, []);
      assert.equal((await client.next({ film }))?.step, "research");
    }));

  test("a link to the registered folder names the same film", () =>
    withHome(async ({ root, home, film }) => {
      const link = join(root, "link");
      symlinkSync(film, link);
      const client = await reach({ home });
      await client.submit({ film: link, step: "research" });
      const opened = await client.gateOpen({ film, stage: "research" });
      assert.equal(opened.gate_id, RESEARCH);
      assert.equal((await client.status({ film: link })).gates.length, 1);
    }));

  test("a film registered after the engine started is found", () =>
    withHome(async ({ root, home, film }) => {
      const client = await reach({ home });
      await client.next({ film });
      const later = makeFilm(join(root, "films", "later"), "later");
      writeRegistry(
        [
          { dir: film, definition: toy() },
          { dir: later, definition: toy("lab") },
        ],
        home,
      );
      const status = await client.status({ film: later });
      assert.equal(status.film, "later");
      assert.equal(status.mode, "lab");
    }));

  test("requests are parsed with the spec's schemas before they reach the process", () =>
    withHome(async ({ home, film }) => {
      const client = await reach({ home });
      const loose = client as unknown as Record<string, (body: unknown) => Promise<unknown>>;
      const bad: [string, unknown][] = [
        ["submit", { film, step: 5 }],
        ["submit", { film, step: "research", extra: true }],
        ["gateOpen", { film }],
        ["gateWait", { gate_id: RESEARCH, maxMs: -1 }],
        ["gateWait", { gate_id: RESEARCH, maxMs: 1.5 }],
        ["gateDecide", { gate_id: RESEARCH, verdict: "maybe" }],
        ["next", { film: "" }],
      ];
      for (const [method, body] of bad) {
        await refused(loose[method]?.(body) ?? Promise.resolve(), { error: "validation" });
      }
      const status = await client.status({ film });
      assert.deepEqual([status.gates, status.stage], [[], "research"]);
    }));

  test("fails at once when the engine it started exits before answering", () =>
    withHome(async ({ home }) => {
      const t0 = Date.now();
      await assert.rejects(
        connect({
          home,
          engine: [process.execPath, "-e", "process.exit(7)"],
          startTimeoutMs: startMs(),
        }),
        (e) => {
          assert.ok(e instanceof EngineUnavailableError, `got ${e}`);
          assert.match(e.message, /exited with code 7 before it answered/);
          return true;
        },
      );
      assert.ok(Date.now() - t0 < 10_000, `took ${Date.now() - t0} ms`);
      assert.equal(existsSync(enginePaths(home).starting), false);
    }));

  test("refuses an engine that speaks another protocol", async () => {
    await withHome(async ({ home }) => {
      const paths = enginePaths(home);
      mkdirSync(home, { recursive: true });
      const fake = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ protocol: 1, version: "9.0.0", pid: 1 }));
      });
      await new Promise<void>((resolve) => fake.listen(paths.socket, resolve));
      try {
        await assert.rejects(reach({ home }), /protocol 1/);
        await assert.rejects(clientOn(paths).info(), /protocol 1/);
      } finally {
        await new Promise<void>((resolve) => fake.close(() => resolve()));
      }
    });
  });
});
