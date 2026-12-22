/**
 * The `check` route through the client, on an engine started as a child on this runtime: the kinds
 * it knows, its pending answer and the report it writes.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { connect, EngineError } from "../../src/client/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { type Home, withHome } from "./helpers.ts";

/** A one-beat film with no voice and nothing made, over the toy film's folder. */
function bare({ film: dir }: Home): void {
  const spec = film([beatRef("b1", 1)], { formats: ["16x9"], driver: { kind: "authored" } });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...spec, id: "toy" }));
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(beat("b1", {})));
}

describe("the check route", () => {
  test("runs every kind, writes the report once, and judges nothing that is not there", () =>
    withHome(async (h) => {
      bare(h);
      const engine = await connect({ home: h.home });
      const first = await engine.check({ film: h.film });
      assert.equal(first.status, "done");
      if (first.status !== "done") return;
      assert.equal(first.verdict, "not judged");
      assert.deepEqual([first.passed, first.failed], [0, 0]);
      assert.ok(first.notJudged >= first.reports.length && first.reports.length >= 15);
      for (const r of first.reports) assert.equal(r.verdict, "not judged", r.kind);
      const path = join(h.film, "critique/checks.json");
      assert.equal(first.written, "critique/checks.json");
      const { status: _, ...summary } = first;
      assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), summary);
      // The same answer again leaves the file alone: a render hashes the film's files.
      const written = statSync(path, { bigint: true }).mtimeNs;
      await engine.check({ film: h.film });
      assert.equal(statSync(path, { bigint: true }).mtimeNs, written);
    }));

  test("refuses an unknown kind, naming the kinds, and an unknown run or format", () =>
    withHome(async (h) => {
      bare(h);
      const engine = await connect({ home: h.home });
      await assert.rejects(engine.check({ film: h.film, kind: "colour" }), (e) => {
        assert.ok(e instanceof EngineError);
        assert.equal(e.body.error, "bad_request");
        assert.match(e.body.message ?? "", /no check "colour"; the checks are all, length, /);
        assert.match(e.body.message ?? "", /voice-cuts/);
        return true;
      });
      await assert.rejects(engine.check({ film: h.film, run: "nothing" }), /no check run/);
      await assert.rejects(engine.check({ film: h.film, format: "1x1" }), /no format 1x1/);
      assert.equal(existsSync(join(h.film, "critique")), false);
    }));

  test("answers pending and hands over the same run's result when asked for it", () =>
    withHome(async (h) => {
      bare(h);
      writeFileSync(join(h.film, "cues.json"), "not json");
      const engine = await connect({ home: h.home });
      let response = await engine.check({ film: h.film, kind: "sync", maxMs: 1 });
      while (response.status === "pending") {
        assert.equal(response.total, 1);
        response = await engine.check({ film: h.film, kind: "sync", run: response.run });
      }
      assert.deepEqual([response.verdict, response.failed], ["failed", 1]);
      assert.equal(response.reports[0]?.findings[0]?.message, "is not JSON");
    }));
});
