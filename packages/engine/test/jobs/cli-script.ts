/** Where the pinned CLI's own script lies, for the tests that read what it ships. */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_HYPERFRAMES_VERSION } from "../../src/jobs/index.ts";

/** Told by a preload into `dir`; undefined where bunx cannot reach the CLI (offline). */
export async function cliScript(dir: string): Promise<string | undefined> {
  const out = join(dir, "cli");
  const tell = `import { realpathSync, writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(out)}, realpathSync(process.argv[1]));`;
  const env = {
    ...process.env,
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(tell)}`,
  };
  await promisify(execFile)("bunx", [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "--version"], {
    env,
    timeout: 60_000,
  }).catch(() => {});
  return existsSync(out) ? readFileSync(out, "utf8") : undefined;
}
