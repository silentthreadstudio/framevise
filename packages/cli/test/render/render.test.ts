/**
 * `framevise render`, run as the binary against a temp engine home: its refusals on a film
 * `framevise new` made, and what it prints and exits with for each answer, which a stub on the
 * engine's socket gives. The renders themselves are the engine's tests.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { framevise, withRig } from "../core/helpers.ts";
import { test } from "../spawning.ts";

type Json = Record<string, unknown>;

test("render exits 2 on a bad call and 3 from a step that does not allow it", () =>
  withRig(async ({ root, home }) => {
    const made = await framevise(["new", "demo", "--json"], root, home);
    assert.equal(made.code, 0, made.stdout);
    const dir = join(root, "demo");
    for (const args of [["render"], ["render", "../up"], ["render", "all", "--format", "4x3"]]) {
      const bad = await framevise([...args, "--json"], dir, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }
    const refused = await framevise(["render", "styleframes", "--json"], dir, home);
    assert.equal(refused.code, 3, refused.stdout);
    assert.equal(
      (refused.json as Json).message,
      "step research does not allow job kind hyperframes",
    );
  }));

test("render sends its request and exits 0 while pending or done, 4 when it failed", () =>
  withRig(async ({ film, home }) => {
    const answers: Json[] = [
      { status: "pending", job: "j1", done: 1, total: 4, progress: 0.25 },
      { status: "done", outputs: [{ beat: "b1", format: "9x16", path: "a.png" }] },
      { status: "failed", outputs: [], misses: [{ message: "moment hook in 9x16: too small" }] },
    ];
    const asked: unknown[] = [];
    let next = 0;
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const info = { protocol: 0, version: "0.0.0", pid: process.pid };
        if (req.url !== "/v0/info") asked.push([req.url, JSON.parse(body)]);
        res.end(JSON.stringify(req.url === "/v0/info" ? info : answers[next++]));
      });
    });
    mkdirSync(home, { recursive: true });
    await new Promise<void>((resolve) => server.listen(enginePaths(home).socket, resolve));
    try {
      for (const [i, code] of [0, 0, 4].entries()) {
        const args = ["render", "styleframes", "--format", "9x16", "--json"];
        const run = await framevise(args, film, home);
        assert.equal(run.code, code, run.stdout);
        assert.deepEqual(run.json, answers[i]);
      }
    } finally {
      server.close();
    }
    const [url, request] = asked[0] as [string, Json];
    assert.equal(url, "/v0/render");
    assert.deepEqual([request.target, request.format], ["styleframes", "9x16"]);
    assert.ok(String(request.film).endsWith("/films/toy"), String(request.film));
  }));
