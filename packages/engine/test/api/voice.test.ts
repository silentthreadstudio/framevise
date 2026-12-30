/**
 * `framevise job run voice` and `job cancel` as the engine answers them, with a stand-in for the
 * audio worker and for the HyperFrames CLI.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  appendFileSync,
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
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type VoiceJobResponse } from "@framevise/spec";
import { buildCueFile } from "../../src/api/cues.ts";
import { openFilms } from "../../src/api/films.ts";
import { createWork, type Work, type WorkOptions } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { measureTakes } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { heardLines } from "../../src/jobs/local-voice.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { readManifest } from "../../src/manifest/write.ts";
import { RefusalError } from "../../src/process/index.ts";
import { checkOutputs } from "../../src/process/outputs.ts";
import { test } from "../helpers/deadline.ts";
import { polish } from "../helpers/rounds.ts";
import { settled, until } from "../helpers/spawning.ts";
import type { StandIn } from "../helpers/voice-worker.ts";
import { ffmpeg } from "../media/fixtures.ts";

const tmp = mkdtempSync(join(tmpdir(), "fv-voice-test-"));
const open: Work[] = [];
after(async () => {
  await Promise.all(open.map((w) => w.close()));
  rmSync(tmp, { recursive: true, force: true });
});

const WORKER = join(import.meta.dirname, "../helpers/voice-worker.ts");

/** Draws each frame as the PNG beside the composition; waits for `hold` to go when it is there. */
const RENDERER = `
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const [hold, ...args] = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
while (existsSync(hold)) await new Promise((r) => setTimeout(r, 20));
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;
writeFileSync(join(tmp, "renderer.mjs"), RENDERER);

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const parsed = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

const LINES = ["A cache is a bet.", "It pays."];

/** A film of two beats at `at`, with its script and lines, on an engine with the stand-ins. */
async function rig(id: string, { at = "script", options = {} as Partial<WorkOptions> } = {}) {
  const dir = join(tmp, id);
  const box = { x: 0, y: 0, w: 64, h: 96 };
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id,
    title: id,
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: {
      "9x16": {
        w: 64,
        h: 96,
        safe: { title: box, action: box, captions: box },
        floors: { textPx: 24, labelCapPx: 24 },
      },
    },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [
      { id: "b1", dur: 0.4, dir: "beats/b1" },
      { id: "b2", dur: 1, dir: "beats/b2" },
    ],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  });
  for (const beat of ["b1", "b2"]) {
    const roots = { "9x16": `beats/${beat}/9x16.html` };
    json(join(dir, `beats/${beat}/beat.json`), {
      id: beat,
      triggers: {},
      cues: {},
      sfx: [],
      roots,
    });
    writeFileSync(join(dir, `beats/${beat}/9x16.html`), "<html></html>");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "color=c=red:s=64x96", "-frames:v", "1"],
      join(dir, `beats/${beat}/9x16.html.png`),
    ]);
  }
  writeFileSync(join(dir, "script.md"), `# Script\n\n> "${LINES[0]}"\n\n- ${LINES[1]}\n`);
  json(join(dir, "voice/lines.json"), { lines: LINES });
  const settings = join(tmp, `${id}.worker.json`);
  const worker = (standIn: StandIn = {}) => json(settings, standIn);
  worker();
  const hold = join(tmp, `${id}.hold`);
  const journal: Journal = openJournal(join(tmp, `${id}.db`));
  const home = join(tmp, `home-${id}`);
  writeRegistry([{ dir, definition: stageGraph() }], home);
  const films = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  });
  const film = films.byDir(dir);
  for (const stage of stageGraph().stages) {
    if (stage.id === at) break;
    journal.appendStage(id, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${id}.${stage.gate}`, stage: stage.id };
    journal.appendGate(id, { ...gate, status: "decided", decision });
  }
  const work = createWork({
    journal,
    log: () => {},
    hyperframes: { cli: () => [process.execPath, join(tmp, "renderer.mjs"), hold] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }), recheckMs: 20 },
    totalMemGb: 16,
    freeDiskGb: () => 100,
    voice: {
      command: (argv) => [
        process.execPath,
        WORKER,
        settings,
        ...argv.slice(argv.indexOf("--in") - 1),
      ],
    },
    ...options,
  });
  open.push(work);
  const ask = (request: Partial<Parameters<Work["voice"]>[1]> = {}) =>
    settled(() => work.voice(film, { film: dir, ...request }));
  const jobs = () => journal.jobs(id);
  const asked = () =>
    existsSync(`${settings}.jobs`)
      ? readFileSync(`${settings}.jobs`, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { task: string; input: Record<string, unknown> })
      : [];
  return { dir, id, journal, film, work, ask, worker, jobs, asked, hold };
}

function done(response: VoiceJobResponse) {
  assert.equal(response.status, "done", JSON.stringify(response));
  return response as Extract<VoiceJobResponse, { status: "done" }>;
}

function failed(response: VoiceJobResponse) {
  assert.equal(response.status, "failed", JSON.stringify(response));
  return (response as Extract<VoiceJobResponse, { status: "failed" }>).misses
    .map((m) => m.message)
    .join("\n");
}

const refused = (error: string, message: RegExp) => (e: unknown) =>
  e instanceof RefusalError &&
  e.body.error === error &&
  message.test([e.message, ...(e.body.misses ?? []).map((m) => m.message)].join("\n"));

/** The files under `voice/` and the pending rows: what a job may leave. */
const left = (dir: string) => [
  ...readdirSync(join(dir, "voice")),
  ...(existsSync(join(dir, ".fv/voice")) ? readdirSync(join(dir, ".fv/voice")) : []),
];

describe("job run voice", () => {
  test("makes a take and one row, and its sources entry passes cues build and submit", async () => {
    const f = await rig("whole");
    const made = done(await f.ask());
    const { take, sources } = made;
    assert.deepEqual(
      [take.id, take.audio, take.words, take.credits, take.seconds],
      ["kokoro-1", "voice/kokoro-1/take.wav", "voice/kokoro-1/words.json", 0, 1],
    );
    assert.deepEqual(readdirSync(join(f.dir, "voice/kokoro-1")).sort(), ["take.wav", "words.json"]);
    const rows = readManifest(f.dir);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]?.files, [
      { path: take.audio, sha256: sha(join(f.dir, take.audio)) },
      { path: take.words, sha256: sha(join(f.dir, take.words)) },
    ]);
    assert.deepEqual(rows[0]?.cost, { credits: 0 });
    assert.deepEqual(
      f.jobs().map((j) => [j.kind, j.status, j.credits ?? 0]),
      [["voice-kokoro", "done", 0]],
    );
    assert.deepEqual(
      f.asked().map((j) => [j.task, j.input.lines]),
      [
        ["speak", LINES],
        ["align", LINES],
      ],
    );

    // Pasted as printed, with each beat's slice of it.
    const file = join(f.dir, "film.json");
    const film = parsed(file);
    film.beats[0].voice = { slice: [0, 0.4], at: 0 };
    film.beats[1].voice = { slice: [0.4, 1], at: 0 };
    json(file, { ...film, sources });
    await measureTakes(f.dir);
    buildCueFile(f.dir);
    for (const step of ["render", "mix", "assemble"] as const) {
      const request = { film: f.dir, ...(step === "render" ? { target: "all" } : {}) };
      const answer = await settled(
        () => f.work[step](f.film, request as never) as Promise<{ status: string }>,
      );
      assert.equal(answer.status, "done", `${step}: ${JSON.stringify(answer)}`);
    }

    const submit = async () => {
      const answer = await f.film.process.submit("script");
      return answer.ok ? "" : answer.misses.map((m) => m.message).join("\n");
    };
    const words = join(f.dir, take.words);
    const before = readFileSync(words);
    appendFileSync(words, " ");
    assert.match(await submit(), /words\.json is not the file manifest\.jsonl records.*kokoro-1/);
    writeFileSync(words, before);
    const script = readFileSync(join(f.dir, "script.md"), "utf8");
    writeFileSync(join(f.dir, "script.md"), script.replace("It pays.", "It pays off."));
    assert.match(await submit(), /script\.md does not hold this spoken line.*"It pays\."/);
    writeFileSync(join(f.dir, "script.md"), script);
    // A line written and not yet spoken is held to the script too.
    json(join(f.dir, "voice/lines.json"), { lines: [...LINES, "Nine in ten."] });
    assert.match(await submit(), /spoken line.*Nine in ten/);
    // Not a part of a longer number either.
    writeFileSync(join(f.dir, "script.md"), `${script}\nIt grew 1.5 percent.\n`);
    json(join(f.dir, "voice/lines.json"), { lines: [...LINES, "5 percent."] });
    assert.match(await submit(), /spoken line.*"5 percent\."/);
    writeFileSync(join(f.dir, "script.md"), script);
    json(join(f.dir, "voice/lines.json"), { lines: LINES });
    polish(f.journal, f.film, "script");
    assert.equal(await submit(), "");
  });

  test("keeps the first take byte for byte, and answers the same words with their take", async () => {
    const f = await rig("again");
    const first = done(await f.ask()).take;
    const bytes = [first.audio, first.words].map((p) => readFileSync(join(f.dir, p)));
    f.worker({ seconds: 2 });
    const second = done(await f.ask({ voice: "bm_george" })).take;
    assert.equal(second.id, "kokoro-2");
    assert.equal(second.seconds, 2);
    assert.deepEqual(
      [first.audio, first.words].map((p) => readFileSync(join(f.dir, p))),
      bytes,
    );
    assert.deepEqual(done(await f.ask()).take, first);
    assert.equal(done(await f.ask({ voice: "bm_george" })).take.id, "kokoro-2");
    assert.equal(f.jobs().length, 2);
    await assert.rejects(
      f.ask({ id: "kokoro-1", speed: 1.2 }),
      refused("validation", /never written over: give another --id/),
    );
    assert.equal(done(await f.ask({ id: "warm", speed: 1.2 })).take.audio, "voice/warm/take.wav");
    // A take whose file changed is not answered with: the words are spoken again.
    appendFileSync(join(f.dir, first.words), " ");
    assert.equal(done(await f.ask()).take.id, "kokoro-3");
  });

  test("prints the amounts and numbers as said, and keeps them in the row", async () => {
    const f = await rig("amounts");
    const amounts = [{ line: "It raised $5.", said: "It raised five dollars." }];
    const numbers = [{ line: "Pages 101-105.", said: "Pages 101 to 105." }];
    f.worker({ amounts, numbers });
    json(join(f.dir, "voice/lines.json"), { lines: LINES, spoken: { $5: "five dollars" } });
    const { take, note } = done(await f.ask());
    assert.deepEqual([take.amounts, take.numbers], [amounts, numbers]);
    assert.match(note, /every line of heard beside script\.md/);
    const params = readManifest(f.dir)[0]?.params as Record<string, unknown>;
    assert.deepEqual([params.amounts, params.numbers], [amounts, numbers]);
    assert.deepEqual(f.asked()[0]?.input.spoken, { $5: "five dollars" });
  });

  test("prints and keeps the whole text as heard, changed or not, in order", async () => {
    const f = await rig("heard");
    // Cut so that a word is lost, one line out of order, one with a form and one with phonemes.
    const lines = ["It pays.", "It is", "safe.", "Ask GPT-4o (twice), then stop.", "A bet."];
    const spoken = { "gpt-4o": "gee pee tee four oh", "then stop": "go on", bet: "/bˈɛt/" };
    json(join(f.dir, "voice/lines.json"), { lines, spoken });
    const { take, note } = done(await f.ask());
    const heard = [
      { line: "It pays.", said: "It pays." },
      { line: "It is", said: "It is" },
      { line: "safe.", said: "safe." },
      { line: lines[3], said: "Ask gee pee tee four oh (twice), go on." },
      { line: "A bet.", said: "A /bˈɛt/.", note: "listen to this one" },
    ];
    assert.deepEqual(take.heard, heard);
    const params = readManifest(f.dir)[0]?.params as Record<string, unknown>;
    assert.deepEqual(params.heard, heard);
    assert.match(note, /every line of heard beside script\.md.*listen to it/);
  });

  test("shows a range or an amount in heard as the worker read it", async () => {
    const f = await rig("ranges");
    const lines = ["They won 3-5.", "It raised $5.", "A bet."];
    const amounts = [{ line: lines[1] as string, said: "It raised five dollars." }];
    const numbers = [{ line: lines[0] as string, said: "They won 3 to 5." }];
    f.worker({ amounts, numbers });
    json(join(f.dir, "voice/lines.json"), { lines, spoken: { $5: "five dollars" } });
    const { take } = done(await f.ask());
    const heard = [...numbers, ...amounts, { line: "A bet.", said: "A bet." }];
    assert.deepEqual(take.heard, heard);
    const params = readManifest(f.dir)[0]?.params as Record<string, unknown>;
    assert.deepEqual(params.heard, heard);
    assert.deepEqual(done(await f.ask()).take.heard, heard);
  });

  test("works out the heard text again, whatever list the row brought", async () => {
    const f = await rig("brought");
    json(join(f.dir, "voice/lines.json"), { lines: LINES, spoken: { bet: "sure thing" } });
    const { take } = done(await f.ask());
    const file = join(f.dir, "manifest.jsonl");
    const row = parsed(file);
    row.params.heard = [];
    // Nor from what the row says was spoken.
    delete row.params.spoken;
    row.params.lines = ["It pays."];
    writeFileSync(file, `${JSON.stringify(row)}\n`);
    assert.deepEqual(done(await f.ask()).take, take);
    assert.equal(take.heard[0]?.said, "A cache is a sure thing.");
    assert.equal(f.jobs().length, 1);
  });

  test("runs the worker with uv kept from installing or fetching anything", async () => {
    const seen: (readonly string[])[] = [];
    const settings = join(tmp, "offline.argv.json");
    json(settings, {});
    const command = (argv: readonly string[]) => {
      seen.push(argv);
      return [process.execPath, WORKER, settings, ...argv.slice(argv.indexOf("--in") - 1)];
    };
    const f = await rig("offline", { options: { voice: { command } } });
    done(await f.ask());
    assert.equal(seen.length, 2);
    for (const argv of seen) {
      assert.deepEqual(argv.slice(0, 5), ["uv", "run", "--no-sync", "--offline", "--project"]);
    }
  });

  test("keeps the other sources of the film in the list it prints", async () => {
    const f = await rig("others");
    const screen = { id: "screen", kind: "recording", tape: "tape.json" };
    const old = {
      id: "narration",
      kind: "voice",
      take: "gone",
      words: "gone.json",
      aligner: { model: "m", stepMs: 20 },
    };
    const file = join(f.dir, "film.json");
    json(file, { ...parsed(file), sources: [screen, old] });
    const { sources } = done(await f.ask());
    assert.deepEqual(sources, [
      screen,
      {
        id: "narration",
        kind: "voice",
        take: "kokoro-1",
        words: "voice/kokoro-1/words.json",
        aligner: { model: "stand-in/align", stepMs: 80 },
      },
    ]);
  });

  test("refuses a broken source by name, and prints no list that would drop it", async () => {
    const f = await rig("broken");
    const file = join(f.dir, "film.json");
    const screen = { id: "screen", kind: "recording", tape: "tape.json" };
    for (const [change, says] of [
      [{ sources: [screen, { id: "x", kind: "recording" }] }, /sources\/1 \("x"\) cannot be read/],
      [{ sources: screen }, /sources cannot be read \(it is not a list\)/],
      [{ timeline: { driver: { type: "nothing" } } }, /timeline\/driver cannot be read/],
    ] as const) {
      const film = parsed(file);
      json(file, { ...film, ...change });
      await assert.rejects(f.ask(), refused("validation", says), JSON.stringify(change));
      json(file, film);
    }
    assert.deepEqual(f.jobs(), []);
  });

  test("reads an odd pair of keys as the worker does", () => {
    for (const [line, key, heard] of [
      ["It is safe — so go.", "safe —", "It is deadly — so go."],
      ["It is safe ... so go.", "safe ...", "It is deadly ... so go."],
      ["It is ( safe ) now.", "( safe", "It is ( deadly ) now."],
    ] as const) {
      const [said] = heardLines([line], { [key]: "safe", safe: "deadly" });
      assert.equal(said?.said, heard, line);
    }
  });

  test("states the aligner's own time step", () => {
    const align = readFileSync(
      join(import.meta.dirname, "../../../../workers/audio/fv_audio/align.py"),
      "utf8",
    );
    assert.equal(Number(/^STEP = ([\d.]+)/m.exec(align)?.[1]) * 1000, 80);
    assert.equal(Number(/^LIMIT = ([\d.]+)/m.exec(align)?.[1]), 120);
  });
});

describe("a voice job that makes no take", () => {
  test("says what installs a missing voice and how big it is, and installs nothing", async () => {
    const worker = mkdtempSync(join(tmp, "worker-"));
    writeFileSync(join(worker, "pyproject.toml"), "");
    writeFileSync(join(worker, "uv"), "#!/bin/sh\ntouch ran\n");
    chmodSync(join(worker, "uv"), 0o755);
    const f = await rig("bare", { options: { voice: { worker, searchPath: worker } } });
    for (const part of [
      /nothing was downloaded/,
      /about 1\.6 GB of models/,
      /`framevise tools install voices`/,
      /uv sync --project '.*' --inexact --frozen --no-dev --group speaking/,
      /fetch-models speaking \(342 MB\)/,
      /fetch-models aligning \(1277 MB\)/,
    ]) {
      await assert.rejects(f.ask(), refused("validation", part));
    }
    assert.deepEqual(f.jobs(), []);
    assert.deepEqual(readdirSync(worker).sort(), ["pyproject.toml", "uv"]);
  });

  test("asks for the packages of this framevise once an update brought others", async () => {
    const worker = mkdtempSync(join(tmp, "worker-"));
    const site = join(worker, ".venv/lib/python3.12/site-packages/numpy-1.9.0.dist-info");
    for (const dir of [site, join(worker, ".venv/bin")]) mkdirSync(dir, { recursive: true });
    for (const file of ["pyproject.toml", "uv", ".venv/bin/python"]) {
      writeFileSync(join(worker, file), "");
    }
    const own =
      'name = "fv-audio"\nversion = "0.0.0"\ndependencies = [\n    { name = "numpy" },\n]\n';
    const numpy = 'name = "numpy"\nversion = "2.0.0"\n';
    writeFileSync(join(worker, "uv.lock"), `[[package]]\n${own}\n[[package]]\n${numpy}`);
    const f = await rig("older", { options: { voice: { worker, searchPath: worker } } });
    const why = /numpy is 1\.9\.0 there, and 2\.0\.0 is wanted.*`framevise tools install voices`/;
    await assert.rejects(f.ask(), refused("validation", why));
    assert.deepEqual(f.jobs(), []);
  });

  test("adds the sizes to the worker's own word of a missing group or model", async () => {
    const f = await rig("group");
    const error = "speak needs the speaking install group, which is not installed: run `uv sync …`";
    f.worker({ fail: { task: "speak", error } });
    const said = failed(await f.ask());
    assert.match(said, /needs the speaking install group.*nothing was downloaded/s);
    assert.match(said, /fetch-models aligning \(1277 MB\)/);
    f.worker({ fail: { task: "align", error: "run `uv run … fetch-models aligning`" } });
    assert.match(failed(await f.ask()), /342 MB/);
    assert.deepEqual(left(f.dir), ["lines.json"]);
    assert.deepEqual(readManifest(f.dir), []);
  });

  test("refuses over 120 seconds of speech in plain words", async () => {
    const f = await rig("long");
    f.worker({ seconds: 121 });
    assert.match(failed(await f.ask()), /121 s of speech, and a take may be 120 s at most/);
    assert.deepEqual(
      f.asked().map((j) => j.task),
      ["speak"],
    );
    assert.deepEqual(left(f.dir), ["lines.json"]);
  });

  test("leaves no take and no row when the worker is killed", async () => {
    const f = await rig("killed");
    f.worker({ die: "align" });
    assert.match(failed(await f.ask()), /did not finish|wrote no result/);
    assert.deepEqual(left(f.dir), ["lines.json"]);
    assert.deepEqual(readManifest(f.dir), []);
    f.worker();
    assert.equal(done(await f.ask()).take.id, "kokoro-1");
  });

  test("adopts a take whose row an engine never wrote, and makes nothing again", async () => {
    const f = await rig("stopped");
    const { take } = done(await f.ask());
    const [row] = readManifest(f.dir);
    const [job] = f.jobs();
    // As an engine stopped after the job's done row and before the manifest's leaves it.
    rmSync(join(f.dir, "manifest.jsonl"));
    json(join(f.dir, ".fv/voice/kokoro-1.json"), { job: job?.id, row });
    writeFileSync(join(f.dir, ".fv/voice/._kokoro-1.json"), "\0\u0005\u0016\u0007");
    assert.deepEqual(done(await f.ask()).take, take);
    assert.deepEqual(readManifest(f.dir), [row]);
    assert.equal(f.jobs().length, 1);
    assert.deepEqual(readdirSync(join(f.dir, ".fv/voice")), ["._kokoro-1.json"]);
  });

  test("never trusts a take no done job made", async () => {
    const f = await rig("forged");
    const { take } = done(await f.ask());
    const [row] = readManifest(f.dir);
    rmSync(join(f.dir, "manifest.jsonl"));
    f.journal.appendJob(f.id, { id: "cut", kind: "voice-kokoro", status: "failed" });
    json(join(f.dir, ".fv/voice/kokoro-1.json"), { job: "cut", row });
    const next = done(await f.ask()).take;
    assert.equal(next.id, "kokoro-2");
    assert.notEqual(next.audio, take.audio);
    assert.deepEqual(
      readManifest(f.dir).map((r) => r.id),
      ["kokoro-2"],
    );
  });

  test("writes nothing outside a film whose manifest links out of it", async () => {
    const f = await rig("linked");
    const outside = join(tmp, "linked-outside.jsonl");
    symlinkSync(outside, join(f.dir, "manifest.jsonl"));
    await assert.rejects(f.ask(), refused("validation", /manifest\.jsonl/));
    assert.deepEqual([existsSync(outside), f.jobs()], [false, []]);
  });

  test("appends no row through a link that came while the voice waited", async () => {
    const f = await rig("late-link");
    const outside = join(tmp, "late-outside.jsonl");
    writeFileSync(f.hold, "");
    const render = () => f.work.render(f.film, { film: f.dir, target: "all", maxMs: 1 });
    await render();
    await until(() => f.jobs()[0]?.status === "running", "the render runs");
    const answer = f.work.voice(f.film, { film: f.dir });
    await until(() => f.jobs().length === 2, "the voice is queued");
    symlinkSync(outside, join(f.dir, "manifest.jsonl"));
    rmSync(f.hold);
    assert.match(failed(await answer), /manifest\.jsonl/);
    assert.equal(existsSync(outside), false);
    await settled(render);
  });

  test("says in plain words that a file stands where a folder is kept", async () => {
    const f = await rig("in-the-way");
    mkdirSync(join(f.dir, ".fv"), { recursive: true });
    writeFileSync(join(f.dir, ".fv/voice"), "x");
    await assert.rejects(f.ask(), refused("validation", /a file stands where.*remove it/));
    assert.deepEqual(f.jobs(), []);
  });

  test("holds a take to its own words at submit", async () => {
    const f = await rig("crossed");
    const first = done(await f.ask());
    const second = done(await f.ask({ voice: "bm_george" })).take;
    const file = join(f.dir, "film.json");
    const stage = stageGraph().stages.find((s) => s.id === "script");
    assert.ok(stage);
    const missed = () =>
      checkOutputs(f.dir, stage)
        .map((m) => m.message)
        .filter((m) => /as the words of the take/.test(m));
    const [own] = first.sources;
    assert.ok(own?.kind === "voice");
    json(file, { ...parsed(file), sources: [own] });
    assert.deepEqual(missed(), []);
    json(join(f.dir, "timeline/words.json"), parsed(join(f.dir, first.take.words)));
    for (const source of [
      { ...own, take: second.id },
      { ...own, words: second.words },
      { ...own, words: "timeline/words.json" },
    ]) {
      json(file, { ...parsed(file), sources: [source] });
      assert.equal(missed().length, 1, `${source.take} ${source.words}`);
      const row = readManifest(f.dir).find((r) => r.id === source.take);
      assert.ok(missed()[0]?.includes(`whose words are ${row?.files[1]?.path}`));
    }
  });

  test("is refused on a step with no voice, and for a film or a choice with none", async () => {
    const early = await rig("early", { at: "look" });
    await assert.rejects(early.ask(), refused("out_of_order", /voice-kokoro/));
    const f = await rig("silent");
    const file = join(f.dir, "film.json");
    json(file, { ...parsed(file), capabilities: { voice: "none" } });
    await assert.rejects(f.ask(), refused("validation", /capabilities\.voice is "none"/));
    json(file, { ...parsed(file), capabilities: { voice: "elevenlabs" } });
    await assert.rejects(f.ask(), refused("validation", /not connected.*nothing was sent/));
    assert.deepEqual(f.jobs(), []);
    assert.equal(done(await f.ask({ with: "kokoro" })).take.id, "kokoro-1");
  });

  test("reads lines.json as a stranger's text", async () => {
    const f = await rig("lines");
    const file = join(f.dir, "voice/lines.json");
    for (const [value, says] of [
      [{ lines: [] }, /lines/],
      [{ lines: ["a\u0007b"] }, /no control character/],
      [{ lines: ["a\nb"] }, /no control character/],
      [{ lines: Array(201).fill("a") }, /lines/],
      [{ lines: ["a".repeat(1001)] }, /lines\/0/],
      [{ lines: ["a"], outDir: "/tmp" }, /outDir/],
      [{ lines: ["a"], spoken: { a: "b\u001b" } }, /spoken/],
    ] as const) {
      json(file, value);
      await assert.rejects(f.ask(), refused("validation", says), JSON.stringify(value));
    }
    writeFileSync(file, " ".repeat(70_000));
    await assert.rejects(f.ask(), refused("validation", /larger than/));
    rmSync(file);
    await assert.rejects(f.ask(), refused("validation", /there is no voice\/lines\.json/));
    assert.deepEqual(f.jobs(), []);
  });
});

describe("a voice job beside a render", () => {
  test("waits for the GPU and says why, and job cancel stops it", async () => {
    const f = await rig("busy");
    writeFileSync(f.hold, "");
    const render = () => f.work.render(f.film, { film: f.dir, target: "all", maxMs: 1 });
    await render();
    await until(() => f.jobs()[0]?.status === "running", "the render runs");
    const voice = () => f.work.voice(f.film, { film: f.dir, maxMs: 1 });
    let last = await voice();
    await until(() => /GPU/.test(f.jobs()[1]?.reason ?? ""), "the voice waits for the GPU");
    last = await voice();
    assert.equal(last.status, "pending");
    assert.match(last.status === "pending" ? (last.reason ?? "") : "", /waiting for a GPU slot/);
    const id = f.jobs()[1]?.id as string;
    // The ask that is waiting is told of the cancel.
    const waiting = f.work.voice(f.film, { film: f.dir });
    assert.equal((await f.work.cancelJob(f.film, id)).job.status, "cancelled");
    assert.match(failed(await waiting), /was cancelled: run it again to start$/);
    assert.equal((await f.work.cancelJob(f.film, id)).note, "this job had already ended");
    await assert.rejects(f.work.cancelJob(f.film, "no-such"), refused("not_found", /job list/));
    // Cancelled between two asks of a poller: the next one is told, and starts nothing.
    assert.equal((await voice()).status, "pending");
    await f.work.cancelJob(f.film, f.jobs()[2]?.id as string);
    await until(() => f.jobs()[2]?.status === "cancelled", "the second is cancelled");
    assert.match(failed(await voice()), /was cancelled: run it again to start$/);
    assert.equal(f.jobs().length, 3);
    // Told once: run again, it starts.
    assert.equal((await voice()).status, "pending");
    assert.equal(f.jobs().length, 4);
    assert.deepEqual(f.asked(), []);
    rmSync(f.hold);
    await settled(render);
    done(await f.ask());
  });
});
