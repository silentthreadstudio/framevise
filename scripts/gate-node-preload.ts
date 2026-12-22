/**
 * Loaded by the gate into each file `node --test` runs. A file that exits 0 by itself takes the tests
 * it had left with it, and node reports it as passed: here `process.exit(0)` in a test file exits 1.
 */
import { writeSync } from "node:fs";

if (process.env.NODE_TEST_CONTEXT) {
  // The test file only: a child it forks inherits execArgv, and may exit 0.
  const ours = (arg: string | undefined) => arg?.includes("gate-node-preload") ?? false;
  const kept = process.execArgv.filter(
    (arg, i, all) => !ours(arg) && !(arg === "--import" && ours(all[i + 1])),
  );
  process.execArgv.splice(0, process.execArgv.length, ...kept);

  const exit = process.exit.bind(process);
  process.exit = (code) => {
    if (Number(code ?? process.exitCode ?? 0) !== 0) return exit(code);
    writeSync(2, `gate: ${process.argv[1]} called process.exit(0): its tests would be lost\n`);
    return exit(1);
  };
}
