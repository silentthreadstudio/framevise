/**
 * The `check` route through the client, on an engine started as a child on this runtime: the kinds
 * it knows, its pending answer and the report it writes.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type CheckRequest, type CheckResponse, CheckSummary } from "@framevise/spec";
import { type Checks, createChecks } from "../../src/api/checks.ts";
import { connect, EngineError } from "../../src/client/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { withHome } from "./helpers.ts";

/** The report as the film folder holds it. */
const stored = (dir: string): CheckSummary =>
  CheckSummary.parse(JSON.parse(readFileSync(join(dir, "critique/checks.json"), "utf8")));

/** A one-beat film with no voice and nothing made. */
function bare(dir: string): void {
  const spec = film([beatRef("b1", 1)], {
    formats: ["16x9", "9x16"],
    driver: { kind: "authored" },
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...spec, id: "toy" }));
  mkdirSync(join(dir, "beats/b1"), { recursive: true });
  const roots = { "16x9": "beats/b1/16x9.html", "9x16": "beats/b1/9x16.html" };
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify({ ...beat("b1", {}), roots }));
}

describe("the check route", () => {
  test("runs every kind, writes a dated report, and judges nothing that is not there", () =>
    withHome(async (h) => {
      bare(h.film);
      const engine = await connect({ home: h.home });
      const first = await engine.check({ film: h.film });
      assert.equal(first.status, "done");
      if (first.status !== "done") return;
      assert.equal(first.verdict, "not judged");
      assert.deepEqual([first.passed, first.failed], [0, 0]);
      assert.ok(first.notJudged >= first.reports.length && first.reports.length >= 15);
      for (const r of first.reports) assert.equal(r.verdict, "not judged", r.kind);
      assert.equal(first.written, "critique/checks.json");
      const { status: _, ...summary } = first;
      assert.deepEqual(stored(h.film), summary);
      assert.deepEqual(summary.asked, { kind: "all" });
      assert.match(summary.note, /cannot be proved/);
      const spec = readFileSync(join(h.film, "film.json"));
      assert.deepEqual(summary.reports[0]?.files, [
        { path: "film.json", sha256: createHash("sha256").update(spec).digest("hex") },
      ]);
    }));

  test("refuses an unknown kind, naming the kinds, and an unknown run or format", () =>
    withHome(async (h) => {
      bare(h.film);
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
      bare(h.film);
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

/** A 20 s deliverable of one format, big enough that its checks take a while. */
async function slow(dir: string): Promise<void> {
  mkdirSync(join(dir, "film/renders"), { recursive: true });
  await ffmpeg([
    ...["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=20", "-c:v", "libx264"],
    ...["-preset", "ultrafast", join(dir, "film/renders/toy-16x9.mp4")],
  ]);
}

/** A run's answer, asked until it is done. */
async function done(checks: Checks, dir: string, first: CheckResponse): Promise<CheckSummary> {
  let response = first;
  while (response.status === "pending") {
    response = await checks.check(dir, { film: dir, run: response.run });
  }
  const { status: _, ...summary } = response;
  return summary;
}

describe("the check report and its queue", () => {
  const tmp = scratch("fv-check-");
  after(tmp.cleanup);
  const made = (name: string) => {
    const dir = join(tmp.dir, name);
    bare(dir);
    return dir;
  };
  const ask = async (checks: Checks, dir: string, request: Partial<CheckRequest> = {}) =>
    done(checks, dir, await checks.check(dir, { film: dir, ...request }));
  const kinds = (s: CheckSummary) => s.reports.map((r) => [r.kind, r.format, r.verdict]);

  test("keeps what one kind does not run again, each with its own date", async () => {
    const dir = made("merged");
    const checks = createChecks();
    const all = await ask(checks, dir);
    writeFileSync(join(dir, "cues.json"), "not json");
    const one = await ask(checks, dir, { kind: "sync" });
    assert.deepEqual(kinds(one), [["sync", undefined, "failed"]]);
    const file = stored(dir);
    assert.deepEqual(file.asked, { kind: "sync" });
    assert.deepEqual(
      file.reports.map((r) => r.kind),
      all.reports.map((r) => r.kind),
    );
    assert.deepEqual([file.verdict, file.failed], ["failed", 1]);
    assert.equal(file.reports.find((r) => r.kind === "length")?.at, all.at);
    assert.equal(file.reports.find((r) => r.kind === "sync")?.at, one.at);
    // Another kind afterwards leaves the failure in the file.
    await ask(checks, dir, { kind: "length" });
    assert.equal(stored(dir).verdict, "failed");
  });

  test("keeps what a kind said of the formats a run did not ask for", async () => {
    const dir = made("formats");
    const checks = createChecks();
    await ask(checks, dir, { kind: "blank" });
    await ask(checks, dir, { kind: "blank", format: "9x16" });
    assert.deepEqual(
      stored(dir).reports.map((r) => [r.format, r.findings.map((f) => f.format)]),
      [
        [undefined, ["16x9"]],
        ["9x16", ["9x16"]],
      ],
    );
  });

  test("keeps what it found when the report cannot be written", async () => {
    const dir = made("folder");
    mkdirSync(join(dir, "critique/checks.json"), { recursive: true });
    const summary = await ask(createChecks(), dir, { kind: "length" });
    assert.equal(summary.written, null);
    assert.match(summary.problem ?? "", /checks\.json cannot be written/);
    assert.equal(summary.reports.length, 1);
  });

  test("writes nothing through a critique folder that leads outside the film", async () => {
    const dir = made("linked");
    const outside = join(tmp.dir, "elsewhere");
    mkdirSync(outside);
    symlinkSync(outside, join(dir, "critique"));
    const summary = await ask(createChecks(), dir, { kind: "length" });
    assert.equal(summary.written, null);
    assert.equal(existsSync(join(outside, "checks.json")), false);
  });

  test("refuses a run whose film changed under it", { timeout: 120_000 }, async () => {
    const dir = made("changed");
    await slow(dir);
    const checks = createChecks();
    const first = await checks.check(dir, { film: dir, maxMs: 1 });
    assert.equal(first.status, "pending");
    writeFileSync(join(dir, "note.txt"), "a new file");
    await assert.rejects(done(checks, dir, first), /changed while it was checked \(note\.txt\)/);
    assert.equal(existsSync(join(dir, "critique/checks.json")), false);
  });

  test("says what a waiting run waits behind, and reads its film when it starts", {
    timeout: 120_000,
  }, async () => {
    const [long, queued] = [made("long"), made("queued")];
    await slow(long);
    const checks = createChecks();
    const first = await checks.check(long, { film: long, maxMs: 1 });
    const waiting = await checks.check(queued, { film: queued, kind: "length", maxMs: 1 });
    assert.equal(waiting.status === "pending" && waiting.behind, "check all of the film toy");
    // Edited while it waits: the run judges the film as it is when it starts.
    writeFileSync(join(queued, "cues.json"), "{}");
    mkdirSync(join(queued, "film/renders"), { recursive: true });
    writeFileSync(join(queued, "film/renders/toy-16x9.mp4"), "not a video");
    const [summary] = await Promise.all([done(checks, queued, waiting), done(checks, long, first)]);
    assert.equal(summary.failed, 1, JSON.stringify(summary));
  });

  test("stops a run nobody asks after, and goes on to the next", {
    timeout: 120_000,
  }, async () => {
    const [left, next] = [made("left"), made("next")];
    await slow(left);
    const checks = createChecks({ abandonMs: 20 });
    const first = await checks.check(left, { film: left, maxMs: 1 });
    assert.equal(first.status, "pending");
    await sleep(100);
    await assert.rejects(
      checks.check(left, { film: left, run: first.status === "pending" ? first.run : "" }),
      /no check run/,
    );
    const summary = await ask(checks, next, { kind: "length" });
    assert.equal(summary.reports.length, 1);
    assert.equal(existsSync(join(left, "critique")), false);
  });
});
