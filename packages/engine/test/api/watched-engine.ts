/**
 * A real engine process for `lost.test.ts`: `serve` as `main.ts` runs it, but looking every 100 ms,
 * with a clock that stands still, so that a look which comes late on a busy machine counts too, and
 * drawing with the stand-in CLI given as its one argument. It also starts a program outside the
 * scheduler, as a still's check does, and writes its pid beside that CLI.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serve } from "../../src/api/index.ts";
import { localExec } from "../../src/media/exec.ts";

const [cli = ""] = process.argv.slice(2);
const engine = await serve({
  watch: { everyMs: 100, now: () => 0 },
  work: {
    hyperframes: { cli: () => [process.execPath, cli] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  },
});
process.once("SIGTERM", () => void engine.stop().then(() => process.exit(0)));
void localExec([
  "/bin/sh",
  "-c",
  'echo $$ > "$0"; exec sleep 120',
  join(dirname(cli), "other.pid"),
]);
writeFileSync(join(dirname(cli), "ready"), "");
