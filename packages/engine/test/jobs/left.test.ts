/** What a killed engine leaves running: the next one ends it, and nothing that only has its number. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../../src/api/index.ts";
import { writtenDown } from "../../src/jobs/proc/left.ts";
import { test } from "../helpers/spawning.ts";
import { SLEEPER, SPAWNS } from "./helpers.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

for (const { name, spawn } of SPAWNS) {
  test(`a starting engine ends the programs an earlier one left (${name})`, async () => {
    const root = mkdtempSync(join(tmpdir(), "fv-left-"));
    const home = join(root, "home");
    mkdirSync(home);
    const file = join(home, "running.json");
    const down = writtenDown(spawn, file);
    const [ours, other] = [down([process.execPath, SLEEPER, "60000"]), spawn(["sleep", "60"])];
    try {
      const rows = JSON.parse(readFileSync(file, "utf8")) as [number, string][];
      assert.deepEqual(rows, [[ours.pid, `${process.execPath} ${SLEEPER} 60000`]]);
      // The system gave the number of one that ended long ago to another program.
      writeFileSync(file, JSON.stringify([...rows, [other.pid, "chrome --headless"]]));
      const said: string[] = [];
      const engine = await serve({ home, log: (line) => said.push(line) });
      await engine.stop();
      assert.equal((await ours.exited).signal, "SIGKILL");
      assert.equal(alive(other.pid), true);
      assert.match(
        said.join("\n"),
        /1 program\(s\) that an earlier engine left running were ended/,
      );
    } finally {
      ours.kill("SIGKILL");
      other.kill("SIGKILL");
      rmSync(root, { recursive: true, force: true });
    }
  });
}
