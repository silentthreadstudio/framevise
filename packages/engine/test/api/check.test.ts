/**
 * The `check` route through the client, on an engine started as a child on this runtime: the kinds
 * it knows, its pending answer and the report it writes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type BeatFilm,
  type CheckRequest,
  type CheckResponse,
  CheckSummary,
} from "@framevise/spec";
import { type Checks, createChecks } from "../../src/api/checks.ts";
import { EngineError } from "../../src/client/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { readFilm } from "../../src/film/index.ts";
import { pictureOf } from "../../src/film/made.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { hashedInOneGo } from "../helpers/busy.ts";
import { stillClock } from "../helpers/clock.ts";
import { test } from "../helpers/deadline.ts";
import { runMs } from "../helpers/spawning.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { reach, withHome } from "./helpers.ts";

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

/** Gives the bare film a voice and a trigger, so that its sync and cue checks have something to read. */
function timed(dir: string): void {
  const spec = {
    ...film([beatRef("b1", 1, { slice: [0, 1], at: 0 })], { formats: ["16x9", "9x16"] }),
  };
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...spec, id: "toy" }));
  const roots = { "16x9": "beats/b1/16x9.html", "9x16": "beats/b1/9x16.html" };
  const own = beat("b1", { triggers: { hook: { t: 0.2 } } });
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify({ ...own, roots }));
  mkdirSync(join(dir, "timeline"), { recursive: true });
  writeFileSync(
    join(dir, "timeline/words.json"),
    JSON.stringify([{ id: "w1", text: "one", start: 0.2, end: 0.5 }]),
  );
}

/** The kinds that passed are those the film has nothing of: no file was judged and passed. */
function onlyAbsent(reports: CheckSummary["reports"]): void {
  for (const r of reports.filter((r) => r.verdict === "passed")) {
    for (const f of r.findings) assert.match(f.message, /^does not apply: /, r.kind);
  }
}

describe("the check route", () => {
  test("runs every kind, writes a dated report, and judges nothing that is not there", () =>
    withHome(async (h) => {
      bare(h.film);
      const engine = await reach({ home: h.home });
      const first = await engine.check({ film: h.film });
      assert.equal(first.status, "done");
      if (first.status !== "done") return;
      assert.equal(first.verdict, "not judged");
      assert.equal(first.failed, 0);
      onlyAbsent(first.reports);
      // Fifteen kinds, the ones of a format once for each of the two.
      assert.ok(first.reports.length > 15);
      assert.equal(first.written, "critique/checks.json");
      const { status: _, ...summary } = first;
      assert.deepEqual(stored(h.film), summary);
      assert.deepEqual(summary.asked, { kind: "all" });
      assert.match(summary.note, /judged by the record/);
      const hash = (path: string) =>
        createHash("sha256")
          .update(readFileSync(join(h.film, path)))
          .digest("hex");
      assert.deepEqual(
        summary.reports[0]?.files.filter((f) => f.sha256 !== null),
        ["beats/b1/beat.json", "film.json"].map((path) => ({ path, sha256: hash(path) })),
      );
    }));

  test("refuses an unknown kind, naming the kinds, and an unknown run or format", () =>
    withHome(async (h) => {
      bare(h.film);
      const engine = await reach({ home: h.home });
      await assert.rejects(engine.check({ film: h.film, kind: "colour" }), (e) => {
        assert.ok(e instanceof EngineError);
        assert.equal(e.body.error, "bad_request");
        assert.match(e.body.message ?? "", /no check "colour"; the checks are all, length, /);
        assert.match(e.body.message ?? "", /voice-cuts/);
        return true;
      });
      await assert.rejects(engine.check({ film: h.film, run: "nothing" }), /no check run/);
      await assert.rejects(engine.check({ film: h.film, format: "1x1" }), (e) => {
        assert.ok(e instanceof EngineError);
        assert.equal(e.body.error, "bad_request");
        assert.match(e.body.message ?? "", /no format 1x1/);
        return true;
      });
      assert.equal(existsSync(join(h.film, "critique")), false);
    }));

  test("answers pending and hands over the same run's result when asked for it", () =>
    withHome(async (h) => {
      bare(h.film);
      timed(h.film);
      writeFileSync(join(h.film, "cues.json"), "not json");
      const engine = await reach({ home: h.home });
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

/**
 * Starts a run and answers once it has judged a cell and has more to judge: it has read the film's
 * state by then, and reads it again only after the last cell, so a change made now is under it.
 */
async function underway(checks: Checks, dir: string): Promise<CheckResponse> {
  let response = await checks.check(dir, { film: dir, maxMs: 1 });
  while (response.status === "pending" && response.done === 0) {
    response = await checks.check(dir, { film: dir, run: response.run, maxMs: 1 });
  }
  assert.ok(response.status === "pending" && response.done < response.total, response.status);
  return response;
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

  /** A film with a passing 16:9 deliverable, its beat cues built. */
  const rendered = async (name: string) => {
    const dir = made(name);
    mkdirSync(join(dir, "film/renders"), { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=1", "-c:v", "libx264"],
      ...["-preset", "ultrafast", join(dir, "film/renders/toy-16x9.mp4")],
    ]);
    return dir;
  };
  const put = (dir: string, path: string, content: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const cell = (s: CheckSummary, kind: string, format?: string) =>
    s.reports.find((r) => r.kind === kind && r.format === format);
  const CHANGED = /^not judged: the film changed since /;

  test("holds one cell for each kind and format, and says which are missing", async () => {
    const dir = await rendered("cells");
    const s = await ask(createChecks(), dir, { kind: "length", format: "16x9" });
    assert.deepEqual(kinds(s), [["length", "16x9", "passed"]]);
    assert.equal(s.verdict, "not judged", "one passing cell is not the film");
    assert.ok(s.missing.includes("length 9x16"), JSON.stringify(s.missing));
    assert.ok(s.missing.includes("sync"));
    assert.equal(cell(s, "length", "16x9")?.findings.length, 1);
  });

  test("counts no cell judged before an edit, whatever runs next", {
    timeout: 60_000,
  }, async () => {
    const dir = await rendered("edited");
    timed(dir);
    const checks = createChecks();
    const before = await ask(checks, dir, { kind: "length" });
    assert.equal(cell(before, "length", "16x9")?.verdict, "passed");
    writeFileSync(join(dir, "beats/b1/16x9.html"), "<html>another picture</html>");
    const after = await ask(checks, dir, { kind: "cue-range" });
    assert.deepEqual(stored(dir), after);
    const stale = cell(after, "length", "16x9");
    assert.equal(stale?.verdict, "not judged");
    assert.match(stale?.findings[0]?.message ?? "", CHANGED);
    assert.equal(after.passed, 0);
    // The same content again is the same film: a touch changes nothing.
    await ask(checks, dir, { kind: "length" });
    utimesSync(join(dir, "film.json"), new Date(), new Date());
    const touched = await ask(checks, dir, { kind: "cue-range" });
    assert.doesNotMatch(cell(touched, "length", "16x9")?.findings[0]?.message ?? "", CHANGED);
  });

  test("counts no cell whose judged file changed, went or arrived", async () => {
    const dir = await rendered("files");
    const checks = createChecks();
    await ask(checks, dir, { kind: "loudness" });
    await ask(checks, dir, { kind: "length" });
    const deliverable = join(dir, "film/renders/toy-16x9.mp4");
    writeFileSync(join(dir, "film/renders/toy-9x16.mp4"), "arrived since");
    writeFileSync(deliverable, "another file");
    const s = await ask(checks, dir, { kind: "cue-range" });
    for (const [kind, format] of [
      ["length", "16x9"],
      ["length", "9x16"],
      ["loudness", "16x9"],
      ["loudness", "9x16"],
    ] as const) {
      assert.match(cell(s, kind, format)?.findings[0]?.message ?? "", CHANGED, `${kind} ${format}`);
    }
  });

  /** Records the file at `path` as made by framevise from the picture the film has now. */
  const record = async (journal: Journal, dir: string, path: string) => {
    const { film: spec } = readFilm(dir);
    assert.ok("beats" in spec);
    const from = await pictureOf(journal, { slug: "toy", dir }, spec, "16x9", undefined, new Map());
    const made = [{ path, sha256: await fileDigest(join(dir, path)), from: { picture: from } }];
    journal.appendJob("toy", { id: "j1", kind: "assemble", status: "done", made });
  };

  test("judges a video by the record of what it was made from, whatever the times say", {
    timeout: 120_000,
  }, async () => {
    const dir = await rendered("recorded");
    const deliverable = "film/renders/toy-16x9.mp4";
    for (const name of ["16x9", "9x16"]) put(dir, `beats/b1/${name}.html`, "<img src=hero.png>");
    put(dir, "beats/b1/hero.png", "drawn");
    const journal = openJournal(join(tmp.dir, "recorded.db"));
    await record(journal, dir, deliverable);
    const checks = createChecks();
    const length = async (of: string, lab = false) => {
      const provenance = { journal, slug: "toy", lab };
      const request = { film: of, kind: "length", format: "16x9" as const };
      const s = await done(checks, of, await checks.check(of, request, provenance));
      return cell(s, "length", "16x9")?.findings[0];
    };
    assert.equal((await length(dir))?.ok, true);
    const later = new Date(Date.now() + 10_000);
    utimesSync(join(dir, "beats/b1/hero.png"), later, later);
    cpSync(dir, `${dir}-copy`, { recursive: true });
    assert.equal((await length(`${dir}-copy`))?.ok, true, "touched and copied");

    put(dir, "beats/b1/hero.png", "drawn anew");
    utimesSync(join(dir, deliverable), later, later);
    for (const lab of [false, true]) {
      const found = await length(dir, lab);
      assert.equal(found?.ok, null);
      assert.match(
        found?.message ?? "",
        /older picture: run framevise render all, then framevise assemble/,
      );
    }
    rmSync(join(dir, "beats/b1/hero.png"));
    assert.equal((await length(dir))?.ok, null, "a deleted source");

    // Bytes framevise did not record: judged only in an imported film, with a note.
    appendFileSync(join(dir, deliverable), "x");
    const foreign = await length(dir);
    assert.equal(foreign?.ok, null);
    assert.match(
      foreign?.message ?? "",
      /did not make it.*framevise render all, then framevise assemble/,
    );
    const imported = await length(dir, true);
    assert.equal(imported?.ok, true, imported?.message);
    assert.match(imported?.note ?? "", /framevise did not make/);
    journal.close();
  });

  test("counts no cell another version of the checks judged", async () => {
    const dir = await rendered("versions");
    const checks = createChecks();
    const report = await ask(checks, dir, { kind: "length" });
    for (const r of report.reports) r.version = "an older one";
    writeFileSync(join(dir, "critique/checks.json"), JSON.stringify(report));
    const after = await ask(checks, dir, { kind: "cue-range" });
    const old = cell(after, "length", "16x9");
    assert.equal(old?.verdict, "not judged");
    assert.match(old?.findings[0]?.message ?? "", /another version of the checks/);
  });

  test("counts no effect's cell once the manifest gives it another file", {
    timeout: 60_000,
  }, async () => {
    const dir = made("manifest");
    const sfx = [
      { id: "on", at: { t: 0.5 }, asset: "tick", gainDb: 0, kind: "action", what: "lands" },
    ];
    const roots = { "16x9": "beats/b1/16x9.html", "9x16": "beats/b1/9x16.html" };
    const b1 = beat("b1", { cues: { hit: { t: 0.5 } }, sfx } as Parameters<typeof beat>[1]);
    writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify({ ...b1, roots }));
    const { film: f, beats, words } = readFilm(dir);
    writeFileSync(
      join(dir, "cues.json"),
      JSON.stringify(buildCues({ film: f as BeatFilm, beats, words }).table),
    );
    mkdirSync(join(dir, "sound"));
    const give = async (name: string, delay: number) => {
      const path = `sound/${name}.wav`;
      await ffmpeg([
        ...["-f", "lavfi", "-i", "sine=f=2000:r=48000:d=0.1"],
        ...["-af", `adelay=${delay}`, join(dir, path)],
      ]);
      return () => {
        const sha256 = createHash("sha256")
          .update(readFileSync(join(dir, path)))
          .digest("hex");
        const row = {
          id: "tick",
          kind: "audio",
          files: [{ path, sha256 }],
          tool: "ffmpeg",
          capability: "sfx",
          provider: "user",
          cost: { credits: 0 },
          licence: { id: "own", commercial: "yes" },
          made: { at: "2026-01-01T00:00:00Z" },
        };
        appendFileSync(join(dir, "manifest.jsonl"), `${JSON.stringify(row)}\n`);
      };
    };
    const [good, late] = [await give("good", 40), await give("late", 300)];
    good();
    const checks = createChecks();
    const on = await ask(checks, dir, { kind: "onsets", format: "16x9" });
    assert.equal(cell(on, "onsets", "16x9")?.verdict, "passed", JSON.stringify(on.reports));
    late();
    const after = await ask(checks, dir, { kind: "sync" });
    assert.match(cell(after, "onsets", "16x9")?.findings[0]?.message ?? "", CHANGED);
    const again = await ask(checks, dir, { kind: "onsets", format: "16x9" });
    assert.equal(cell(again, "onsets", "16x9")?.verdict, "failed");
  });

  test("never lets one format's run touch another format's cell", async () => {
    const dir = made("formats");
    mkdirSync(join(dir, "film/renders"), { recursive: true });
    writeFileSync(join(dir, "film/renders/toy-16x9.mp4"), "junk");
    const checks = createChecks();
    await ask(checks, dir, { kind: "length" });
    for (const format of ["9x16", "16x9", "9x16"] as const) {
      const s = await ask(checks, dir, { kind: "length", format });
      assert.equal(cell(s, "length", "16x9")?.verdict, "failed", format);
      assert.equal(s.verdict, "failed");
    }
    // A kind with no formats has one cell, whatever format is asked for.
    const sync = await ask(checks, dir, { kind: "sync", format: "9x16" });
    assert.equal(sync.reports.filter((r) => r.kind === "sync").length, 1);
    assert.equal(cell(sync, "sync")?.format, undefined);
  });

  test("does not stop a run whose caller it was too busy to hear", {
    timeout: 120_000,
  }, async () => {
    const dir = made("busy");
    await slow(dir);
    const checks = createChecks({ abandonMs: 200 });
    const clock = stillClock();
    let asked: Promise<CheckResponse>;
    try {
      const first = await clock.until(checks.check(dir, { film: dir, maxMs: 1 }));
      assert.ok(first.status === "pending");
      // The engine did nothing else for all the time it waits for a caller, and gets to what its
      // caller sent meanwhile after that time is over.
      clock.sleep(1000);
      await clock.pass(20);
      asked = checks.check(dir, { film: dir, run: first.run });
    } finally {
      clock.stop();
    }
    const summary = await done(checks, dir, await asked);
    assert.ok(summary.reports.length > 0);
  });

  test("keeps what it found when the report cannot be written", async () => {
    const dir = made("folder");
    mkdirSync(join(dir, "critique/checks.json"), { recursive: true });
    const summary = await ask(createChecks(), dir, { kind: "length" });
    assert.equal(summary.written, null);
    assert.match(summary.problem ?? "", /checks\.json cannot be written/);
    assert.equal(summary.reports.length, 2);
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

  test("writes nothing through a link that stays inside the film", async () => {
    const folder = made("linked-folder");
    mkdirSync(join(folder, "kept"));
    symlinkSync("kept", join(folder, "critique"));
    const file = made("linked-file");
    mkdirSync(join(file, "critique"));
    symlinkSync("../film.json", join(file, "critique/checks.json"));
    const spec = readFileSync(join(file, "film.json"), "utf8");
    for (const dir of [folder, file]) {
      const summary = await ask(createChecks(), dir, { kind: "length" });
      assert.equal(summary.written, null);
      assert.match(summary.problem ?? "", /is a link/);
    }
    assert.equal(existsSync(join(folder, "kept/checks.json")), false);
    assert.equal(readFileSync(join(file, "film.json"), "utf8"), spec);
  });

  test("refuses a run whose film changed under it", { timeout: 120_000 }, async () => {
    const dir = made("changed");
    await slow(dir);
    const checks = createChecks();
    const first = await underway(checks, dir);
    writeFileSync(join(dir, "note.txt"), "a new file");
    await assert.rejects(done(checks, dir, first), /changed while it was checked \(note\.txt\)/);
    assert.equal(existsSync(join(dir, "critique/checks.json")), false);
  });

  test("refuses a run whose deliverable changed under it", { timeout: 120_000 }, async () => {
    const dir = made("rerendered");
    await slow(dir);
    const checks = createChecks();
    const first = await underway(checks, dir);
    writeFileSync(join(dir, "film/renders/toy-16x9.mp4"), "rendered again");
    await assert.rejects(done(checks, dir, first), /toy-16x9\.mp4/);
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
    const clock = stillClock();
    try {
      const first = await clock.until(checks.check(left, { film: left, maxMs: 1 }));
      assert.ok(first.status === "pending");
      await clock.pass(100);
      await assert.rejects(checks.check(left, { film: left, run: first.run }), /no check run/);
    } finally {
      clock.stop();
    }
    const summary = await ask(checks, next, { kind: "length" });
    assert.equal(summary.reports.length, 2);
    assert.equal(existsSync(join(left, "critique")), false);
  });
});

describe("how a check reads and writes a film's files", () => {
  /** A one-beat film with a voice stem's and a cue table's places, on a real engine. */
  const hostile = (put: (dir: string) => void, then: (s: CheckSummary, dir: string) => void) =>
    withHome(async (h) => {
      bare(h.film);
      timed(h.film);
      mkdirSync(join(h.film, "film/renders"), { recursive: true });
      mkdirSync(join(h.film, "sound/stems"), { recursive: true });
      mkdirSync(join(h.film, "critique"), { recursive: true });
      put(h.film);
      const engine = await reach({ home: h.home });
      const ask = async () => {
        let r = await engine.check({ film: h.film });
        while (r.status === "pending") r = await engine.check({ film: h.film, run: r.run });
        return r;
      };
      // Old code never answers: it reads a device for ever, or waits on a pipe.
      const over = new AbortController();
      const late = sleep(runMs(), undefined, { signal: over.signal }).then(() => {
        throw new Error("no answer in time: the engine read what it had refused");
      });
      try {
        const { status: _, ...summary } = await Promise.race([ask(), late]);
        then(summary, h.film);
      } finally {
        over.abort();
      }
    });
  const pipe = (path: string) => execFileSync("mkfifo", [path]);
  const said = (s: CheckSummary, kind: string) =>
    s.reports
      .find((r) => r.kind === kind)
      ?.findings.map((f) => f.message)
      .join(" | ") ?? "";
  const DELIVERABLE = "film/renders/toy-16x9.mp4";
  const STEM = "sound/stems/voice.wav";

  for (const [what, make, why] of [
    ["a link to a device", (p: string) => symlinkSync("/dev/zero", p), /outside the film folder/],
    ["a named pipe", pipe, /named pipe/],
  ] as const) {
    test(
      `names ${what} at a deliverable, a stem or the cue table, and never reads it`,
      {
        timeout: 60_000,
      },
      () =>
        hostile(
          (dir) => {
            for (const path of [DELIVERABLE, STEM, "cues.json"]) make(join(dir, path));
          },
          (s) => {
            assert.match(said(s, "length"), why);
            assert.match(said(s, "cue-range"), why);
            onlyAbsent(s.reports);
          },
        ),
    );
  }

  test(
    "reads no report that is a named pipe, and says why it writes none",
    {
      timeout: 60_000,
    },
    () =>
      hostile(
        (dir) => pipe(join(dir, "critique/checks.json")),
        (s) => {
          assert.equal(s.written, null);
          assert.match(s.problem ?? "", /checks\.json is not a file but a named pipe/);
        },
      ),
  );

  const tmp = scratch("fv-check-read-");
  after(tmp.cleanup);
  const made = (name: string) => {
    const dir = join(tmp.dir, name);
    bare(dir);
    return dir;
  };
  const run = async (checks: Checks, dir: string, request: Partial<CheckRequest> = {}) =>
    done(checks, dir, await checks.check(dir, { film: dir, ...request }));

  test("reads no cue table or report past its size limit", { timeout: 60_000 }, async () => {
    const dir = made("large-records");
    timed(dir);
    mkdirSync(join(dir, "critique"));
    for (const path of ["cues.json", "critique/checks.json"]) {
      writeFileSync(join(dir, path), "");
      truncateSync(join(dir, path), 5 * 2 ** 20);
    }
    const s = await run(createChecks(), dir);
    const sync = s.reports.find((r) => r.kind === "sync");
    assert.equal(sync?.findings[0]?.ok, null);
    assert.match(sync?.findings[0]?.message ?? "", /larger than 4 MiB/);
    assert.equal(s.written, null);
    assert.match(s.problem ?? "", /checks\.json is larger than 4 MiB/);
    assert.equal(statSync(join(dir, "critique/checks.json")).size, 5 * 2 ** 20);
  });

  test("judges nothing of a film past the footage limit, and says why", async () => {
    for (const [name, limits] of [
      ["bytes", { maxBytes: 1000 }],
      ["files", { maxFiles: 2 }],
    ] as const) {
      const dir = made(`over-${name}`);
      writeFileSync(join(dir, "footage.mov"), Buffer.alloc(2000));
      // A passing cell from a run within the limits must not survive one past them.
      writeFileSync(join(dir, "cues.json"), "not json");
      await run(createChecks(), dir, { kind: "sync" });
      const s = await run(createChecks(limits), dir, { kind: "length" });
      assert.deepEqual([s.verdict, s.passed, s.failed], ["not judged", 0, 0], name);
      for (const r of s.reports) {
        assert.equal(r.verdict, "not judged", `${name}: ${r.kind}`);
        assert.match(r.findings[0]?.message ?? "", /more than .* check reads/, name);
      }
      assert.equal(s.reports.length, 3, name);
      assert.deepEqual(stored(dir), s);
    }
  });

  test("replaces a hard-linked report and leaves the other file as it was", async () => {
    const dir = made("hard-linked");
    const outside = join(tmp.dir, "owners.txt");
    writeFileSync(outside, "the owner's own file");
    mkdirSync(join(dir, "critique"));
    linkSync(outside, join(dir, "critique/checks.json"));
    const s = await run(createChecks(), dir, { kind: "length" });
    assert.equal(readFileSync(outside, "utf8"), "the owner's own file");
    assert.equal(s.written, "critique/checks.json");
    assert.deepEqual(stored(dir), s);
    assert.deepEqual(readdirSync(join(dir, "critique")), ["checks.json"]);
  });

  test("sees a judged file rewritten in place with its old size and date", async () => {
    const dir = made("rewritten");
    writeFileSync(join(dir, "cues.json"), "not json");
    const checks = createChecks();
    await run(checks, dir, { kind: "sync" });
    const file = join(dir, "cues.json");
    const { atime, mtime } = statSync(file);
    // Another change time: a pause that is too long does no harm, and a slow machine only adds to it.
    await sleep(20);
    writeFileSync(file, "NOT JSON");
    utimesSync(file, atime, mtime);
    const s = await run(checks, dir, { kind: "length" });
    const sync = s.reports.find((r) => r.kind === "sync");
    assert.match(sync?.findings[0]?.message ?? "", /^not judged: the film changed since /);
  });

  test("gives way while it reads 2 GB of footage", { timeout: 120_000 }, async () => {
    const dir = made("footage");
    writeFileSync(join(dir, "footage.mov"), "");
    truncateSync(join(dir, "footage.mov"), 2e9);
    const hashed = hashedInOneGo();
    try {
      const s = await run(createChecks(), dir);
      assert.ok(s.reports.length > 15);
      const most = hashed.most();
      assert.ok(most > 0 && most < 5e8, `${most} bytes in one go`);
    } finally {
      hashed.stop();
    }
  });
});
