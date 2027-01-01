/**
 * The repo's gate (`bun run gate`; `bun scripts/gate.ts <step>…` runs only those). It runs each step in order, stops at the first that fails, and ends
 * with every test and step that did not run, and why (gate-report.ts), so a skip never reads as green.
 * A focused test (`only`) fails its step, and so does a node test file that calls `process.exit(0)`.
 * SIGINT or SIGTERM stops what it runs (gate-run.ts) and it still ends with those lines.
 *
 * It fetches what the tests need and nothing else: the Electron binary bun.lock pins, through Electron's
 * own installer and checksums, and the audio worker's speaking group from its uv.lock. It downloads no
 * model; the model tests run only when the engine home already holds them.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type Case,
  closingLines,
  merge,
  readReport,
  type StepNotRun,
  skipsOf,
} from "./gate-report.ts";
import {
  catchSignals,
  execute,
  Failed,
  interruption,
  type Options,
  run as start,
} from "./gate-run.ts";
import { filesToRepeat, stillOpen } from "./test-twice.ts";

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

/** A command of a step, from the repo's root unless it says otherwise. */
const run = (command: string, args: string[] = [], options: Partial<Options> = {}) =>
  start(command, args, { cwd: ROOT, ...options });

const runs = new Map<string, { runner: string; cases: Case[] }>();
const notRun: StepNotRun[] = [];

/** Reads a runner's report after it, pass or fail. A run that passed and left none fails the step. */
async function reported(
  runner: string,
  name: string,
  test: (report: string) => Promise<void>,
): Promise<Case[]> {
  const report = join(REPORTS, `${name}.xml`);
  const read = () => readReport(existsSync(report) ? readFileSync(report, "utf8") : "", ROOT);
  let found = read();
  try {
    await test(report);
  } finally {
    found = read();
    runs.set(name, { runner, cases: found.cases });
  }
  if (found.focused.length > 0) {
    throw new Failed(`focused (only) in ${name}: ${found.focused.join("; ")}`);
  }
  if (found.cases.length === 0)
    throw new Failed(`${name} wrote no test report: its skips are unknown`);
  return found.cases;
}

/** The gate's Bun tests are the root `test` script, so its limit on a test is theirs. */
export const bunTestArgs = (report: string) => [
  "run",
  "test",
  "--reporter=junit",
  `--reporter-outfile=${report}`,
];

async function electron() {
  if (process.platform !== "darwin") return;
  const env = { ...process.env };
  for (const name of ELECTRON_OVERRIDES) delete env[name];
  // The installer keeps what it downloads in the user's cache, so a machine downloads it once.
  await run("node", [join(ELECTRON, "install.js")], { env });
  const binary = join(ELECTRON, "dist/Electron.app/Contents/MacOS/Electron");
  if (!existsSync(binary)) throw new Failed(`Electron's installer left no binary at ${binary}`);
}

/**
 * A node test script of a workspace, run with a JUnit report beside its usual output. With
 * `FV_TWICE=1`, as on GitHub's borrowed Macs, files that failed run once more, alone (test-twice.ts).
 */
async function nodeTests(folder: string, script: string, name: string) {
  const cwd = join(ROOT, folder);
  const command = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).scripts[script];
  const preload = pathToFileURL(join(import.meta.dirname, "gate-node-preload.ts")).href;
  const report = join(REPORTS, `${name}.xml`);
  const test = async (report: string, files?: string[]) => {
    const flags =
      `--import ${JSON.stringify(preload)} ` +
      "--test-reporter=spec --test-reporter-destination=stdout " +
      `--test-reporter=junit --test-reporter-destination=${JSON.stringify(report)}`;
    if (!command.includes("node --test "))
      throw new Failed(`${folder} ${script} runs no node --test`);
    // The workspace's tools and the root's (tsc), as `bun run` would find them.
    const bins = [join(cwd, "node_modules/.bin"), join(ROOT, "node_modules/.bin")];
    const env = { ...process.env, PATH: [...bins, process.env.PATH].join(delimiter) };
    const line = files
      ? `node --test ${flags} ${files.map((file) => JSON.stringify(file)).join(" ")}`
      : command.replace("node --test ", `node --test ${flags} `);
    await run(line, [], { cwd, env, shell: true });
  };
  try {
    await reported("node", name, test);
  } catch (e) {
    const again = process.env.FV_TWICE === "1" && !interruption() ? filesToRepeat(report) : [];
    if (again.length === 0) throw e;
    console.log(`\nOnce more, alone: ${again.join(", ")}\n`);
    await reported("node", `${name}-again`, (report) => test(report, again));
    const open = stillOpen(report, join(REPORTS, `${name}-again.xml`));
    if (open.length > 0) throw new Failed(`failed, and did not run again: ${open.join("; ")}`);
    console.log(`::warning::passed only the second time: ${again.join(", ")}`);
  }
}

async function testNode() {
  for (const name of readdirSync(join(ROOT, "packages")).sort()) {
    const manifest = join(ROOT, "packages", name, "package.json");
    if (!existsSync(manifest)) continue;
    if (!JSON.parse(readFileSync(manifest, "utf8")).scripts?.["test:node"]) continue;
    await nodeTests(`packages/${name}`, "test:node", `node-${name}`);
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

async function pytest(name: string, report: string, targets: string[], env: NodeJS.ProcessEnv) {
  const project = ["run", "--project", AUDIO, "--locked", "--exact"];
  const group = name === "audio-speaking" ? ["--group", "speaking"] : [];
  await run("uv", [...project, ...group, "pytest", ...targets, "-q", `--junitxml=${report}`], {
    env,
  });
}

/** The mixer's own packages only: what proves the worker works without the voice groups. */
async function testAudio() {
  await reported("pytest", "audio", (report) =>
    pytest("audio", report, [AUDIO], audioEnv("audio")),
  );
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
async function models(env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  const home =
    process.env.FV_AUDIO_MODELS ||
    process.env.FRAMEVISE_HOME ||
    join(process.env.HOME ?? "", "Library/Application Support/framevise");
  const check =
    'from fv_audio import models\nfor g in ("speaking", "aligning"): models.installed(g)';
  const found = await execute(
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
    { cwd: ROOT, env: { ...env, FRAMEVISE_HOME: home }, quiet: true },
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

async function testSpeaking() {
  if (!APPLE_SILICON) {
    notRun.push({ step: "speaking group", reason: "its packages (mlx) run on Apple silicon only" });
    return;
  }
  // With no run without the group to go by (this step asked for alone), the whole suite.
  const plain = runs.get("audio")?.cases;
  const targets = plain ? filesOf(plain, AUDIO) : [AUDIO];
  if (targets.length === 0) return;
  const env = audioEnv("audio-speaking");
  await run("uv", ["sync", "--project", AUDIO, "--locked", "--group", "speaking"], { env });
  // The same test a job makes: without the group every test that needs it would only skip.
  const present = 'from fv_audio.groups import require\nrequire("the gate", "speaking")';
  await run(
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
  const extra = await models(env);
  await reported("pytest", "audio-speaking", (report) =>
    pytest("audio-speaking", report, targets, audioEnv("audio-speaking", extra)),
  );
}

const STEPS: [string, () => Promise<unknown>][] = [
  ["typecheck", () => run("bun", ["run", "typecheck"])],
  ["lint", () => run("bun", ["run", "lint"])],
  ["deps", () => run("bun", ["run", "deps"])],
  ["electron", electron],
  [
    "test",
    () =>
      reported("bun", "bun", (report) =>
        // CI=true is what makes bun refuse a `.only`, naming its file and line.
        run("bun", bunTestArgs(report), {
          env: { ...process.env, CI: "true" },
        }),
      ),
  ],
  ["test:node", testNode],
  ["test:audio", testAudio],
  ["test:audio speaking", testSpeaking],
  [
    "test:capture",
    async () => {
      await run("bun", ["install", "--cwd", "workers/capture", "--frozen-lockfile"]);
      await nodeTests("workers/capture", "test", "node-capture");
    },
  ],
];

async function main(): Promise<number> {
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
  catchSignals();
  for (const [step, work] of STEPS) {
    if (asked.length > 0 && !asked.includes(step)) {
      notRun.push({ step, reason: "not asked for" });
      continue;
    }
    const signal = interruption();
    if (signal && !failed) failed = { step, code: 128 + constants.signals[signal] };
    if (failed) {
      const why = signal ? `interrupted by ${signal}` : `${failed.step} failed`;
      notRun.push({ step, reason: `not reached: ${why}` });
      continue;
    }
    console.log(`\ngate: ${step}`);
    const start = Date.now();
    let error: unknown;
    try {
      await work();
    } catch (thrown) {
      error = thrown;
    }
    const stopped = interruption();
    if (stopped) error = new Failed(`interrupted by ${stopped}`, 128 + constants.signals[stopped]);
    if (error) {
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

if (import.meta.main) process.exitCode = await main();
