/**
 * Stands in for the HyperFrames CLI in hyperframes.test.ts: `render <project> ... --fps <f>
 * --start <s> --end <e> ... --output <dir>` writes the frames a png-sequence render of that span
 * would, numbered from 1 as the CLI numbers them. A project named `fail` prints the CLI's JSON
 * error envelope and exits 1.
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

const project = args[1] ?? "";
if (basename(project) === "fail") {
  process.stdout.write(
    `${JSON.stringify({ ok: false, error: { code: "runtime_error", message: "the page never got ready" } })}\n`,
  );
  process.exit(1);
}

const fps = Number(flag("--fps"));
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * fps);
const out = flag("--output");
mkdirSync(out, { recursive: true });
for (let k = 1; k <= count; k++) {
  writeFileSync(join(out, `frame_${String(k).padStart(6, "0")}.png`), "");
}
