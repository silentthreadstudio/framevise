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

/** More files than this at once are no moment's standstill. */
const MOST = 3;

/** The files with a failed test in a report of `bun test`. */
export function failedFiles(report: string): string[] {
  const files = [
    ...report.matchAll(/<testcase\b[^>]*?\bfile="([^"]+)"[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g),
  ]
    .filter(([, , inside]) => /<(failure|error)\b/.test(inside ?? ""))
    .map(([, file = ""]) => file);
  return [...new Set(files)];
}

function run(args: string[]): number {
  const all = ["test", "--timeout", "60000", ...args];
  return spawnSync("bun", all, { stdio: "inherit" }).status ?? 1;
}

if (import.meta.main) {
  const folder = mkdtempSync(join(tmpdir(), "fv-twice-"));
  const report = join(folder, "report.xml");
  let code = run(["--reporter=junit", `--reporter-outfile=${report}`, ...process.argv.slice(2)]);
  const failed = code !== 0 && existsSync(report) ? failedFiles(readFileSync(report, "utf8")) : [];
  rmSync(folder, { recursive: true, force: true });
  if (failed.length > 0 && failed.length <= MOST) {
    console.log(`\nOnce more, alone: ${failed.join(", ")}\n`);
    code = Math.max(...failed.map((file) => run([`./${file}`])));
    if (code === 0) console.log(`::warning::passed only the second time: ${failed.join(", ")}`);
  }
  process.exit(code);
}
