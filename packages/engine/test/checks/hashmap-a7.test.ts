/**
 * Local-only: A7's four checks run on the hash map film's approved masters. Their results are
 * printed for the owner: a master failing one is a finding, not a broken build. Each test requires
 * that its check ran and measured something, and that it reads the masters as calibrated (the
 * verifier's round-3 probes): floors flags only text under half the floor (the ticket's "No."),
 * onsets times effects against their beats' picture cues and finds none late, freeze passes and
 * still catches a frozen second seeded into the footage. Determinism is reported only.
 * Skips unless FV_HASHMAP_LAB points at the lab's `projects/hashmap` folder. The suites after it
 * need no lab: how `lab.ts` imports it, and how a film.json pin reaches the HyperFrames CLI.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { HyperframesRunners, runnerOf } from "@framevise/spec";
import {
  checkDeterminism,
  DETERMINISM_SECONDS,
  hyperframesFrames,
} from "../../src/checks/determinism.ts";
import { checkFloors, lowestFloor, textLines } from "../../src/checks/floors.ts";
import { checkOnsets, ONSET_FRAMES } from "../../src/checks/onsets.ts";
import { checkFreeze, type FormatFiles } from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import { readFilm } from "../../src/film/index.ts";
import { createScheduler, hyperframesRunner } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { frames } from "../../src/media/measure.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { killAndWait, killPid } from "../helpers/child-exit.ts";
import { test } from "../helpers/deadline.ts";
import { runMs, until } from "../helpers/spawning.ts";
import { IDLE } from "../jobs/helpers.ts";
import { tempJournal } from "../journal/adapters.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import {
  effects,
  FORMATS,
  hashmap,
  imported,
  LAB,
  master,
  present,
  ROOTS,
  masters as rendered,
  skip,
  unfit,
} from "./lab.ts";

const tmp = scratch("fv-hashmap-a7-");
after(tmp.cleanup);

const masters = Object.fromEntries(FORMATS.map((f) => [f, master(f)])) as FormatFiles;
const noMasters = unfit(rendered());

/**
 * Prints the report for the owner, with the count of passes, failures and findings not judged,
 * and each note; requires that the check measured something.
 */
function reported(r: CheckReport) {
  const count = (ok: boolean | null) => r.findings.filter((f) => f.ok === ok).length;
  const notes = r.findings.filter((f) => f.note).length;
  const mark = (ok: boolean | null) => (ok === null ? "--  " : ok ? "ok  " : "FAIL");
  console.log(
    `[${r.kind}] ${r.ok ? "PASS" : "FAIL"}: ${count(true)} pass, ${count(false)} fail, ${count(null)} not judged, ${notes} with a note\n${r.findings
      .map(
        (f) =>
          `  ${mark(f.ok)} ${f.format ?? ""} ${f.subject}: ${f.message}${f.note ? ` (note: ${f.note})` : ""}`,
      )
      .join("\n")}`,
  );
  assert.ok(r.findings.length > 0, `${r.kind} measured nothing`);
}

describe("A7 on the hash map's masters (reported, local-only)", () => {
  const h = present ? hashmap() : undefined;

  test("freeze: no still over 1 s", { skip: noMasters, timeout: 300_000 }, async () => {
    const r = await checkFreeze({ files: masters });
    reported(r);
    assert.ok(r.ok, "the masters hold no still over a second");
  });

  test("freeze: catches a second and a half frozen into the master's footage", {
    skip: unfit(rendered(["16x9"])),
    timeout: 120_000,
  }, async () => {
    // Three seconds of the 16:9 master with its frame 30 held for 45 more frames (1.5 s).
    const seeded = join(tmp.dir, "frozen-16x9.mp4");
    await ffmpeg([
      ...["-t", "3", "-i", master("16x9"), "-an"],
      ...["-vf", "loop=loop=45:size=1:start=30", "-c:v", "libx264", "-crf", "15", seeded],
    ]);
    const r = await checkFreeze({ files: { "16x9": seeded } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /holds still from (0\.9|1\.0)\d* s to 2\.5\d* s/);
  });

  test("onsets: every effect lands -1 to +3 frames from its picture cue", {
    skip,
    timeout: 300_000,
  }, async () => {
    if (!h) return;
    const list = await effects(h, tmp.dir);
    const r = await checkOnsets({ effects: list, fps: h.film.fps });
    reported(r);
    // Timed against the beats' picture cues, not each effect's own start.
    const pictured = list.filter((e) => e.cueFrom?.includes(" cue "));
    assert.ok(pictured.length >= 100, `${pictured.length} effects have a picture cue`);
    assert.ok(pictured.some((e) => e.cue !== e.at));
    // None lands late; the ones that fail sit under -1 frame, by less than half a frame more.
    for (const f of r.findings) {
      const frames = Number(/\((-?[\d.]+) frames\)/.exec(f.message)?.[1] ?? 0);
      assert.ok(frames <= ONSET_FRAMES.max + 1e-3, `${f.subject}: ${f.message}`);
      if (f.ok === false) {
        assert.ok(frames < ONSET_FRAMES.min, `${f.subject}: ${f.message}`);
        assert.ok(frames > ONSET_FRAMES.min - 0.5, `${f.subject}: ${f.message}`);
      }
    }
  });

  test("floors: text on the rendered frames at or over each format's floor", {
    skip: noMasters,
    timeout: 600_000,
  }, async () => {
    if (!h) return;
    const r = await checkFloors({ film: h.film, files: masters });
    reported(r);
    // Only the ticket's "No." is under the floor: every flagged line's cap is under half of it.
    for (const f of r.findings.filter((x) => x.ok === false)) {
      const spec = f.format ? h.film.formats[f.format] : undefined;
      const half = spec ? lowestFloor(spec) / 2 : 0;
      for (const line of f.message.split("; ").slice(0, -1)) {
        const cap =
          /^([\d.]+) px cap/.exec(line)?.[1] ??
          /allows a cap of [\d.]+-([\d.]+) px/.exec(line)?.[1];
        assert.ok(Number(cap) < half, `${f.format} ${f.subject}: ${line}`);
      }
    }
  });

  test("floors: measures cap height on the frames the verifier measured by hand", {
    skip: noMasters,
    timeout: 120_000,
  }, async () => {
    /** The lines on one frame of a format's master. */
    const linesOn = async (format: (typeof FORMATS)[number], frame: number) => {
      const d = await frames(master(format), [frame]);
      try {
        return textLines(d.read(frame), d.w, d.h);
      } finally {
        d.close();
      }
    };
    const near = (ls: Awaited<ReturnType<typeof linesOn>>, x: number, y: number) =>
      ls.find((l) => Math.abs(l.x - x) <= 12 && Math.abs(l.y - y) <= 12);
    // 9:16 code: `coats.get("Ada")` measures its capital A (54), not t (52) or d (57).
    assert.deepEqual(
      [
        near(await linesOn("9x16", 45), 190, 206)?.capPx,
        near(await linesOn("9x16", 45), 190, 206)?.xPx,
      ],
      [54, 43],
    );
    // 1:1 code: the same line at its floor, 50.
    assert.equal(near(await linesOn("1x1", 45), 82, 838)?.capPx, 50);
    // 9:16 tag "Lin", set at an angle in italic: its L (58), not "in".
    assert.equal(near(await linesOn("9x16", 825), 605, 1226)?.capPx, 58);
    // 16:9 sums: digits at 43-44 on a line of lowercase x-height 33-34.
    const sums = await linesOn("16x9", 2415);
    assert.deepEqual([near(sums, 1023, 866)?.capPx, near(sums, 1023, 866)?.xPx], [44, 34]);
    // 16:9 italic "or: next": lowercase only, so no cap on screen; its x-height allows the floor.
    const next = near(await linesOn("16x9", 1215), 958, 400);
    assert.deepEqual([next?.capPx, next?.capRange], [undefined, [35, 44.8]]);
    // 16:9 frame 1485: Zoe's dotted path is not text.
    assert.ok((await linesOn("16x9", 1485)).every((l) => (l.capPx ?? 99) > 30));
  });

  test("the hash map film's runner pin is read from film.json and follows it", { skip }, () => {
    // A copy of the imported film with its pin changed: the film the check reads follows it.
    const copy = join(tmp.dir, "repinned");
    cpSync(imported(), copy, { recursive: true });
    const path = join(copy, "film.json");
    const json = JSON.parse(readFileSync(path, "utf8"));
    json.runners.hyperframes = "0.10.99";
    writeFileSync(path, JSON.stringify(json));
    assert.equal(runnerOf(hashmap(copy).film.runners).version, "0.10.99");
  });

  test("determinism: 2 s rendered twice plus a cold start, two beats", {
    skip,
    timeout: 900_000,
  }, async () => {
    if (!h) return;
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const scheduler = createScheduler({
      journal,
      runners: [hyperframesRunner()],
      machine: { memBudgetGb: 11 },
    });
    try {
      const subjects = (
        [
          ["b1-hook", "16x9"],
          ["b8-resize", "9x16"],
        ] as const
      ).map(([id, format]) => {
        // The CLI writes its own state into the project, so it renders a copy of the beat.
        const project = join(tmp.dir, "beats", id);
        cpSync(join(LAB, "beats", id), project, { recursive: true });
        rmSync(join(project, "renders"), { recursive: true, force: true });
        const ref = h.film.beats.find((b) => b.id === id);
        const span = DETERMINISM_SECONDS * h.film.fps;
        const from = Math.round(((ref?.dur ?? 0) * h.film.fps - span) / 2);
        return {
          subject: `${id} ${format}`,
          render: hyperframesFrames(scheduler, {
            film: "hashmap",
            project,
            composition: ROOTS[format],
            // The pin film.json gives (D44: the lab's 0.10.49 is the masters' version only).
            runners: HyperframesRunners.parse(h.film.runners),
            fps: h.film.fps,
          }),
          from,
          to: from + span,
        };
      });
      // Reported only: b8-resize's second render once differed past the tolerance (frame 181).
      reported(await checkDeterminism({ subjects, dir: join(tmp.dir, "renders"), film: tmp.dir }));
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });
});

const LAB_TS = new URL("./lab.ts", import.meta.url).href;

/** Stands in for the importer: writes part of a film, logs `<pid> <folder>`, then ends as told. */
const STUB = `
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
export async function importHashmap({ to }) {
  mkdirSync(to, { recursive: true });
  writeFileSync(to + "/half", "half an import");
  appendFileSync(process.env.STUB_LOG, process.pid + " " + to + "\\n");
  // Keeps writing, as the real importer does, and remakes its folder if that is removed.
  for (let i = 0; process.env.STUB === "writes" && i < 1200; i++) {
    mkdirSync(to, { recursive: true });
    writeFileSync(to + "/part-" + (i % 10), "more");
    await new Promise((r) => setTimeout(r, 50));
  }
  if (process.env.STUB === "fails") throw new Error("the stub refuses");
}
`;

/**
 * A lab just present enough for `lab.ts`, and a temp folder of its own for the test processes run
 * against it, so their sweeps never reach another run's folders.
 */
function fakeLab(name: string) {
  const root = join(tmp.dir, name);
  const temp = join(root, "temp");
  for (const dir of ["film", "narration"]) mkdirSync(join(root, "lab", dir), { recursive: true });
  mkdirSync(temp);
  writeFileSync(join(root, "lab", "film", "edl.md"), "30 fps\n");
  writeFileSync(join(root, "lab", "narration", "E-words.json"), "[]");
  writeFileSync(join(root, "stub.mjs"), STUB);
  const log = join(root, "stub.log");
  const env = { ...process.env, FV_HASHMAP_LAB: join(root, "lab"), TMPDIR: temp, STUB_LOG: log };
  /** The argv of a test process that runs `body` with `lab.ts` as `lab`. */
  const argv = (body: string) => [
    "-e",
    `import(${JSON.stringify(LAB_TS)}).then((lab) => { ${body} })`,
  ];
  return {
    temp,
    env,
    argv,
    stub: JSON.stringify(pathToFileURL(join(root, "stub.mjs")).href),
    imports: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1) : []),
    /** Runs `body` in a test process to its end and returns what it printed. */
    run(body: string, stub = "") {
      const r = spawnSync(process.execPath, argv(body), {
        env: { ...env, STUB: stub },
        encoding: "utf8",
        timeout: runMs(),
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    },
  };
}

describe("the hash map lab import (stub lab)", () => {
  test("runs on first use, once per process, and its folder goes with the process", () => {
    const lab = fakeLab("once");
    const out = lab.run(`
      console.log("loaded " + require("node:fs").readdirSync(process.env.TMPDIR).length);
      console.log(lab.imported(${lab.stub}) === lab.imported(${lab.stub}));
    `);
    assert.equal(out, "loaded 0\ntrue\n");
    assert.equal(lab.imports().length, 1);
    assert.deepEqual(readdirSync(lab.temp), []);
  });

  test("a failed import fails what reads the film, once, not what only loads it", () => {
    const lab = fakeLab("fails");
    const out = lab.run(
      `
      for (let i = 0; i < 2; i++) {
        try { lab.imported(${lab.stub}); } catch (e) { console.log(e.message.split("\\n")[0]); }
      }
      const h = lab.hashmap();
      console.log("built");
      try { h.film; } catch (e) { console.log("read: " + e.message.includes("the stub refuses")); }
      try { Object.keys({ ...h }); } catch (e) { console.log("listed: " + e.message.includes("the stub refuses")); }
    `,
      "fails",
    );
    assert.match(
      out,
      /^(importing the lab failed \(exit 1\).*\n){2}built\nread: true\nlisted: true\n$/,
    );
    assert.equal(lab.imports().length, 1);
    assert.deepEqual(readdirSync(lab.temp), []);
  });

  test("the real importer's refusal reaches the film's reader", () => {
    const lab = fakeLab("refused");
    const out = lab.run(`
      const h = lab.hashmap();
      console.log("built");
      try { h.film; } catch (e) { console.log(e.message); }
    `);
    assert.match(out, /^built\nimporting the lab failed[\s\S]*is not the hash map lab/);
  });

  test("a runner killed mid-import leaves its folder, and the next import sweeps it", async () => {
    const lab = fakeLab("killed");
    const runner = spawn(process.execPath, lab.argv(`lab.imported(${lab.stub});`), {
      env: { ...lab.env, STUB: "writes" },
      stdio: "ignore",
    });
    const events = runner as unknown as { on(event: "exit", listener: () => void): void };
    const exited = new Promise<void>((done) => events.on("exit", done));
    let orphan = 0;
    try {
      await until(() => lab.imports().length > 0, "the import started");
      const [pid, to = ""] = (lab.imports()[0] ?? "").split(" ");
      orphan = Number(pid);
      assert.ok(orphan > 0, "the import started");
      runner.kill("SIGKILL");
      await exited;
      assert.ok(existsSync(join(to, "half")), "the killed runner left its half import");
      lab.run(`lab.imported(${lab.stub});`);
      // Many of the stub's writes later: an importer still running would have remade its folder.
      await sleep(500);
      assert.equal(existsSync(dirname(to)), false);
      assert.deepEqual(readdirSync(lab.temp), []);
    } finally {
      await killAndWait(runner);
      // Should the importer outlive its killed runner, it is this test's to end.
      await killPid(orphan);
    }
  });

  test("the sweep keeps a running process's folder, and a young one that names none", () => {
    const lab = fakeLab("sweep");
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const folder = (name: string) => {
      mkdirSync(join(lab.temp, `fv-hashmap-film-${name}`, "hashmap"), { recursive: true });
      return `fv-hashmap-film-${name}`;
    };
    const live = folder(`${process.pid}-Ab12cd`);
    const young = folder("Ab12cd");
    folder(`${gone}-Ab12cd`);
    const old = join(lab.temp, folder("Ef34gh"));
    const past = new Date(Date.now() - 25 * 60 * 60 * 1000);
    utimesSync(old, past, past);
    // The live folder is as old: age alone never takes a folder whose process runs.
    utimesSync(join(lab.temp, live), past, past);
    lab.run(`lab.imported(${lab.stub});`);
    assert.deepEqual(readdirSync(lab.temp).sort(), [live, young].sort());
  });
});

describe("a film's HyperFrames pin", () => {
  test("in film.json is the version the runner hands its CLI", async () => {
    const dir = mkdtempSync(join(tmp.dir, "pinned-"));
    const put = (path: string, json: unknown) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), JSON.stringify(json));
    };
    const pinned = film([beatRef("b1", 2)], {
      formats: ["16x9"],
      runners: { hyperframes: "0.10.99" },
    });
    put("film.json", pinned);
    put("beats/b1/beat.json", beat("b1", {}));
    put("timeline/words.json", []);
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const versions: string[] = [];
    const scheduler = createScheduler({
      journal,
      runners: [
        hyperframesRunner({
          cli: (version) => {
            versions.push(version);
            return ["false"];
          },
        }),
      ],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
    });
    try {
      const read = readFilm(dir).film;
      const render = hyperframesFrames(scheduler, {
        film: read.id,
        project: dir,
        runners: HyperframesRunners.parse(read.runners),
        fps: read.fps,
      });
      await assert.rejects(render(0, 6, join(dir, "frames")), /hyperframes failed/);
      assert.deepEqual(versions, ["0.10.99"]);
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });
});
