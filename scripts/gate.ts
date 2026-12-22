/**
 * The repo's gate (`bun run gate`; `bun scripts/gate.ts <step>…` runs only those). It runs each step in order, stops at the first that fails, and ends
 * with every test and step that did not run, and why (gate-report.ts), so a skip never reads as green.
 *
 * It fetches what the tests need and nothing else: the Electron binary bun.lock pins, through Electron's
 * own installer and checksums, and the audio worker's speaking group from its uv.lock. It downloads no
 * model; the model tests run only when the engine home already holds them.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import {
  type Case,
  closingLines,
  merge,
  readCases,
  type StepNotRun,
  skipsOf,
} from "./gate-report.ts";

const ROOT = resolve(import.meta.dirname, "..");
const AUDIO = join(ROOT, "workers/audio");
const OUT = join(ROOT, "dist/gate");
const REPORTS = join(OUT, "reports");
const ELECTRON = join(ROOT, "packages/desktop/node_modules/electron");
const APPLE_SILICON = process.platform === "darwin" && process.arch === "arm64";

/** Settings that would fetch another binary, or take its checksum from the server that sends it. */
const ELECTRON_OVERRIDES = [
  "electron_use_remote_checksums",
  "npm_config_electron_use_remote_checksums",
  "npm_config_platform",
  "npm_config_arch",
  "ELECTRON_INSTALL_PLATFORM",
  "ELECTRON_INSTALL_ARCH",
  "ELECTRON_OVERRIDE_DIST_PATH",
];

class Failed extends Error {
  code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

interface Options {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  shell?: boolean;
}

/** Runs a command with its output on the gate's, and fails the step with its exit code. */
function run(command: string, args: string[] = [], { cwd = ROOT, ...options }: Options = {}) {
  const done = spawnSync(command, args, { cwd, stdio: "inherit", ...options });
  if (done.status !== 0) {
    const how = done.error?.message ?? done.signal ?? `exit ${done.status}`;
    throw new Failed(`${[command, ...args].join(" ")}: ${how}`, done.status ?? 1);
  }
}

const runs = new Map<string, { runner: string; cases: Case[] }>();
const notRun: StepNotRun[] = [];

/** Reads a runner's report after it, pass or fail. A run that passed and left none fails the step. */
function reported(runner: string, name: string, test: (report: string) => void): Case[] {
  const report = join(REPORTS, `${name}.xml`);
  const read = () => (existsSync(report) ? readCases(readFileSync(report, "utf8"), ROOT) : []);
  let cases: Case[] = [];
  try {
    test(report);
  } finally {
    cases = read();
    runs.set(name, { runner, cases });
  }
  if (cases.length === 0) throw new Failed(`${name} wrote no test report: its skips are unknown`);
  return cases;
}

function electron() {
  if (process.platform !== "darwin") return;
  const env = { ...process.env };
  for (const name of ELECTRON_OVERRIDES) delete env[name];
  // The installer keeps what it downloads in the user's cache, so a machine downloads it once.
  run("node", [join(ELECTRON, "install.js")], { env });
  const binary = join(ELECTRON, "dist/Electron.app/Contents/MacOS/Electron");
  if (!existsSync(binary)) throw new Failed(`Electron's installer left no binary at ${binary}`);
}

/** A node test script of a workspace, run with a JUnit report beside its usual output. */
function nodeTests(folder: string, script: string, name: string) {
  const cwd = join(ROOT, folder);
  const command = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).scripts[script];
  reported("node", name, (report) => {
    const flags =
      "--test-reporter=spec --test-reporter-destination=stdout " +
      `--test-reporter=junit --test-reporter-destination=${JSON.stringify(report)}`;
    if (!command.includes("node --test "))
      throw new Failed(`${folder} ${script} runs no node --test`);
    // The workspace's tools and the root's (tsc), as `bun run` would find them.
    const bins = [join(cwd, "node_modules/.bin"), join(ROOT, "node_modules/.bin")];
    const env = { ...process.env, PATH: [...bins, process.env.PATH].join(delimiter) };
    run(command.replace("node --test ", `node --test ${flags} `), [], { cwd, env, shell: true });
  });
}

function testNode() {
  for (const name of readdirSync(join(ROOT, "packages")).sort()) {
    const manifest = join(ROOT, "packages", name, "package.json");
    if (!existsSync(manifest)) continue;
    if (!JSON.parse(readFileSync(manifest, "utf8")).scripts?.["test:node"]) continue;
    nodeTests(`packages/${name}`, "test:node", `node-${name}`);
  }
}

/** uv in an environment of the gate's own, so no run changes what another, or the developer, runs with. */
function audioEnv(name: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extra,
    UV_PROJECT_ENVIRONMENT: join(OUT, name),
  };
  delete env.VIRTUAL_ENV;
  if (!("FV_AUDIO_MODELS" in extra)) delete env.FV_AUDIO_MODELS;
  return env;
}

function pytest(name: string, report: string, targets: string[], env: NodeJS.ProcessEnv) {
  const project = ["run", "--project", AUDIO, "--locked", "--exact"];
  const group = name === "audio-speaking" ? ["--group", "speaking"] : [];
  run("uv", [...project, ...group, "pytest", ...targets, "-q", `--junitxml=${report}`], { env });
}

/** The mixer's own packages only: what proves the worker works without the voice groups. */
function testAudio() {
  reported("pytest", "audio", (report) => pytest("audio", report, [AUDIO], audioEnv("audio")));
}

/** The files holding what the run without the group skipped; the whole suite if one cannot be told. */
export function filesOf(cases: Case[], folder: string): string[] {
  const files = new Set<string>();
  for (const c of cases) {
    if (c.skipped === undefined) continue;
    const parts = (c.file || c.name).split(".");
    while (parts.length > 0 && !existsSync(`${join(folder, ...parts)}.py`)) parts.pop();
    if (parts.length === 0) return [folder];
    files.add(`${join(folder, ...parts)}.py`);
  }
  return [...files];
}

/** The engine home's models if it holds both, else why the model tests do not run. */
function models(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const home =
    process.env.FV_AUDIO_MODELS ||
    process.env.FRAMEVISE_HOME ||
    join(process.env.HOME ?? "", "Library/Application Support/framevise");
  const check =
    'from fv_audio import models\nfor g in ("speaking", "aligning"): models.installed(g)';
  const found = spawnSync(
    "uv",
    [
      "run",
      "--project",
      AUDIO,
      "--locked",
      "--exact",
      "--group",
      "speaking",
      "python",
      "-c",
      check,
    ],
    { cwd: ROOT, env: { ...env, FRAMEVISE_HOME: home }, encoding: "utf8" },
  );
  if (found.status === 0) return { FV_AUDIO_MODELS: home };
  const why =
    found.stderr
      .trim()
      .split("\n")
      .at(-1)
      ?.replace(/^.*JobError: /, "") ?? "";
  return { FV_AUDIO_NO_MODELS: `the gate downloads no model: ${why.split(": run `")[0]}` };
}

function testSpeaking() {
  if (!APPLE_SILICON) {
    notRun.push({ step: "speaking group", reason: "its packages (mlx) run on Apple silicon only" });
    return;
  }
  // With no run without the group to go by (this step asked for alone), the whole suite.
  const plain = runs.get("audio")?.cases;
  const targets = plain ? filesOf(plain, AUDIO) : [AUDIO];
  if (targets.length === 0) return;
  const env = audioEnv("audio-speaking");
  run("uv", ["sync", "--project", AUDIO, "--locked", "--group", "speaking"], { env });
  // The same test a job makes: without the group every test that needs it would only skip.
  const present = 'from fv_audio.groups import require\nrequire("the gate", "speaking")';
  run(
    "uv",
    [
      "run",
      "--project",
      AUDIO,
      "--locked",
      "--exact",
      "--group",
      "speaking",
      "python",
      "-c",
      present,
    ],
    { env },
  );
  const extra = models(env);
  reported("pytest", "audio-speaking", (report) =>
    pytest("audio-speaking", report, targets, audioEnv("audio-speaking", extra)),
  );
}

const STEPS: [string, () => void][] = [
  ["typecheck", () => run("bun", ["run", "typecheck"])],
  ["lint", () => run("bun", ["run", "lint"])],
  ["deps", () => run("bun", ["run", "deps"])],
  ["electron", electron],
  [
    "test",
    () =>
      void reported("bun", "bun", (report) =>
        run("bun", ["test", "--reporter=junit", `--reporter-outfile=${report}`]),
      ),
  ],
  ["test:node", testNode],
  ["test:audio", testAudio],
  ["test:audio speaking", testSpeaking],
  [
    "test:capture",
    () => {
      run("bun", ["install", "--cwd", "workers/capture", "--frozen-lockfile"]);
      nodeTests("workers/capture", "test", "node-capture");
    },
  ],
];

function main(): number {
  rmSync(REPORTS, { recursive: true, force: true });
  mkdirSync(REPORTS, { recursive: true });
  const times: string[] = [];
  let failed: { step: string; code: number } | undefined;
  const asked = process.argv.slice(2);
  const unknown = asked.filter((name) => !STEPS.some(([step]) => step === name));
  if (unknown.length > 0) {
    console.error(`gate: no such step: ${unknown.join(", ")}`);
    return 2;
  }
  for (const [step, work] of STEPS) {
    if (asked.length > 0 && !asked.includes(step)) {
      notRun.push({ step, reason: "not asked for" });
      continue;
    }
    if (failed) {
      notRun.push({ step, reason: `not reached: ${failed.step} failed` });
      continue;
    }
    console.log(`\ngate: ${step}`);
    const start = Date.now();
    try {
      work();
    } catch (error) {
      console.error(`gate: ${step} failed: ${error instanceof Error ? error.message : error}`);
      failed = { step, code: error instanceof Failed ? error.code : 1 };
    }
    times.push(`${step} ${((Date.now() - start) / 1000).toFixed(1)} s`);
  }

  // pytest ran twice: a test the second run executed did run.
  const [plain, speaking] = [runs.get("audio"), runs.get("audio-speaking")];
  if (plain && speaking) {
    runs.set("audio", { runner: "pytest", cases: merge(plain.cases, speaking.cases) });
    runs.delete("audio-speaking");
  }
  console.log(`\ngate: time per step: ${times.join(", ")}`);
  for (const line of closingLines(skipsOf([...runs.values()]), notRun, failed?.step)) {
    console.log(line);
  }
  return failed?.code ?? 0;
}

if (import.meta.main) process.exitCode = main();
