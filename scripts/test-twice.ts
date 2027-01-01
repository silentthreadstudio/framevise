/**
 * The tests of the app and the engine, as GitHub runs them: `bun scripts/test-twice.ts --shard=1/4`.
 *
 * A borrowed Mac stands still for a moment at times, and a test that watches the app sees it. So a
 * file that failed runs once more, alone and from the start. What is really broken fails again. A
 * file that needed it is named at the end: one that is named often has something to repair.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readReport } from "./gate-report.ts";

/** More files than this at once are no moment's standstill. */
const MOST = 3;

const CASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
const value = (attributes: string, name: string) =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? "";

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

/** The failed tests of a report: the name of each, and its file where the report tells it. */
export function failedTests(report: string): { name: string; file: string | undefined }[] {
  return [...report.matchAll(CASE)]
    .filter(([, , inside]) => /<(failure|error)\b/.test(inside ?? ""))
    .map(([, attributes = "", inside = ""]) => {
      const file = value(attributes, "file");
      // node names where `test` was called, which can be a helper: the trace leads to the file itself.
      const traced = /(?:file:\/\/)?(\/[^\s():]+\.test\.[cm]?[jt]sx?):\d+/.exec(inside)?.[1];
      return {
        name: value(attributes, "name"),
        file: TEST_FILE.test(file) ? file : (traced ?? (file || undefined)),
      };
    });
}

/**
 * The files of the report at `path` that run once more: none where it is missing, names too many, or
 * tells of one failed test not where it stands.
 */
export function filesToRepeat(path: string): string[] {
  const report = existsSync(path) ? readFileSync(path, "utf8") : "";
  const tests = failedTests(report);
  const files = [...new Set(tests.flatMap(({ file }) => file ?? []))];
  // A focused test left others out, which the repeat would hide.
  const whole = tests.every(({ file }) => file) && readReport(report, "").focused.length === 0;
  return whole && files.length <= MOST ? files : [];
}

/** The tests that failed in the report at `first` and did not run and pass in the one at `second`. */
export function stillOpen(first: string, second: string): string[] {
  const [before, after] = [first, second].map((path) => readFileSync(path, "utf8"));
  const passed = new Set(
    [...(after ?? "").matchAll(CASE)]
      .filter(([, , inside]) => !/<(failure|error|skipped)\b/.test(inside ?? ""))
      .map(([, attributes = ""]) => value(attributes, "name")),
  );
  return failedTests(before ?? "").flatMap(({ name }) => (passed.has(name) ? [] : name));
}

function run(args: string[]): number {
  const all = ["test", "--timeout", "60000", ...args];
  return spawnSync("bun", all, { stdio: "inherit" }).status ?? 1;
}

if (import.meta.main) {
  const folder = mkdtempSync(join(tmpdir(), "fv-twice-"));
  const report = (name: string) => join(folder, `${name}.xml`);
  const reported = (name: string, args: string[]) =>
    run(["--reporter=junit", `--reporter-outfile=${report(name)}`, ...args]);
  let code = reported("first", process.argv.slice(2));
  const failed = code === 0 ? [] : filesToRepeat(report("first"));
  if (failed.length > 0) {
    console.log(`\nOnce more, alone: ${failed.join(", ")}\n`);
    code = reported(
      "second",
      failed.map((file) => (file.startsWith("/") ? file : `./${file}`)),
    );
    const open = code === 0 ? stillOpen(report("first"), report("second")) : [];
    if (open.length > 0) {
      console.log(`failed, and did not run again: ${open.join("; ")}`);
      code = 1;
    }
    if (code === 0) console.log(`::warning::passed only the second time: ${failed.join(", ")}`);
  }
  rmSync(folder, { recursive: true, force: true });
  process.exit(code);
}
