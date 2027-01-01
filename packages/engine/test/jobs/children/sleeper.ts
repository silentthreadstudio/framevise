/**
 * A fake job process: `sleeper.ts <ms> [ignore-term] [grandchild]`.
 *   prints `pid <pid>`, sleeps `ms`, exits 0. SIGUSR2 ends its sleep at once.
 *   ignore-term  keeps running through SIGTERM, as a render's work did once its wrapper was killed,
 *                and prints `term` for each.
 *   grandchild   first starts a second sleeper in its process group and prints `grandchild <pid>`,
 *                then exits without waiting for it, as a render can leave a headless Chrome.
 * It exits on its own after a minute, so a failed test never leaves it running.
 */
import { spawn } from "node:child_process";

const [ms = "0", ...flags] = process.argv.slice(2);
setTimeout(() => process.exit(2), 60_000).unref();

if (flags.includes("ignore-term")) process.on("SIGTERM", () => process.stdout.write("term\n"));
process.on("SIGUSR2", () => process.exit(0));
process.stdout.write(`pid ${process.pid}\n`);
if (flags.includes("grandchild")) {
  const child = spawn(process.execPath, [import.meta.filename, "60000"], { stdio: "ignore" });
  process.stdout.write(`grandchild ${child.pid}\n`);
  child.unref();
}
setTimeout(() => process.exit(0), Number(ms));
