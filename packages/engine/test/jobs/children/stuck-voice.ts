/**
 * Stands in for the audio worker when it stops moving or is slow: `<dir> <how> <speak|align>
 * --in job.json --out result.json`. Like `uv`, it says nothing itself and works in a child, here
 * in a group of its own. `how` is `<task>:stuck` or `<task>:once` (every time, or the first time,
 * that task leaves half of what it makes and sleeps), or `busy`: each task takes processor
 * time, as loading a model does, and lets four looks see it, six times over, saying nothing. Else it answers as
 * `helpers/voice-worker.ts` does. A child that is up writes its pid to `<dir>/up` (see
 * `holdLooks`), and every pid is noted in `<dir>/pids`. It ends by itself should a test fail to
 * stop it.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Events = { once(event: "exit", listener: (code: number | null) => void): void };

const WORKER = join(import.meta.dirname, "..", "..", "helpers", "voice-worker.ts");

const note = (dir: string) => appendFileSync(join(dir, "pids"), `${process.pid}\n`);
const up = (dir: string) => writeFileSync(join(dir, "up"), String(process.pid));

function work(dir: string, how: string, args: string[]): void {
  const [task = "", , job = "", , result = ""] = args;
  note(dir);
  if (how === "busy") {
    const allow = join(dir, "allow");
    const pause = new Int32Array(new SharedArrayBuffer(4));
    writeFileSync(allow, "0");
    up(dir);
    for (let n = 0; n < 6; n++) {
      // A model being loaded: busy, and silent.
      const from = process.cpuUsage();
      let took = process.cpuUsage(from);
      while (took.user + took.system < 300_000) took = process.cpuUsage(from);
      writeFileSync(allow, "4");
      while (readFileSync(allow, "utf8").trim() !== "0") Atomics.wait(pause, 0, 0, 20);
    }
  } else {
    const [at, times] = how.split(":");
    const marker = join(dir, "hung");
    if (at === task && (times === "stuck" || !existsSync(marker))) {
      writeFileSync(marker, "");
      const { outDir } = JSON.parse(readFileSync(job, "utf8")).input;
      const file = task === "speak" ? "take.wav" : "words.json";
      writeFileSync(join(outDir, file), "half");
      writeFileSync(join(outDir, `.${file}.0123.part`), "half");
      writeFileSync(result, '{"id":');
      up(dir);
      setTimeout(() => {}, 120_000);
      return;
    }
    // As the worker does, it writes over nothing.
    const { outDir } = JSON.parse(readFileSync(job, "utf8")).input;
    if (existsSync(join(outDir, task === "speak" ? "take.wav" : "words.json"))) process.exit(3);
  }
  const argv = [WORKER, join(dir, "settings.json"), ...args];
  process.exit(spawnSync(process.execPath, argv, { stdio: "inherit" }).status ?? 1);
}

if (import.meta.main) {
  const [first = "", ...rest] = process.argv.slice(2);
  if (first === "--work") {
    const [dir = "", how = "", ...args] = rest;
    work(dir, how, args);
  } else {
    note(first);
    const argv = [import.meta.filename, "--work", first, ...rest];
    const child = spawn(process.execPath, argv, { stdio: "inherit", detached: true });
    // With two @types/node versions installed, ChildProcess loses its events.
    (child as unknown as Events).once("exit", (code) => process.exit(code ?? 1));
  }
}
