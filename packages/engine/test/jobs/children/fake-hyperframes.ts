/**
 * Stands in for the HyperFrames CLI in hyperframes.test.ts: `render <project> ... --fps <f>
 * --start <s> --end <e> ... --output <dir>` writes the frames a png-sequence render of that span
 * would, numbered from 1 as the CLI numbers them. A project named `fail`, or a render without
 * `--no-browser-gpu` (the software raster every render must use), prints the CLI's JSON error
 * envelope and exits 1. Otherwise it first prints `env <HYPERFRAMES_NO_TELEMETRY>
 * <DO_NOT_TRACK> <inherited|bare>`, so a test can see the environment it was given.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  const value = i >= 0 ? args[i + 1] : undefined;
  if (value === undefined) throw new Error(`fake-hyperframes: missing ${name}`);
  return value;
};

const fail = (message: string) => {
  process.stdout.write(
    `${JSON.stringify({ ok: false, error: { code: "runtime_error", message } })}\n`,
  );
  process.exit(1);
};

const project = args[1] ?? "";
if (basename(project) === "fail") fail("the page never got ready");
if (!args.includes("--no-browser-gpu")) fail("rendered on the GPU: pass --no-browser-gpu");

const env = process.env;
process.stdout.write(
  `env ${env.HYPERFRAMES_NO_TELEMETRY} ${env.DO_NOT_TRACK} ${env.PATH ? "inherited" : "bare"}\n`,
);

const fps = Number(flag("--fps"));
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * fps);
const out = flag("--output");
mkdirSync(out, { recursive: true });
for (let k = 1; k <= count; k++) {
  writeFileSync(join(out, `frame_${String(k).padStart(6, "0")}.png`), "");
}
