/**
 * Measures a packaged Framevise.app for the T2 handoff and prints Markdown table rows. macOS only.
 *
 *   bun run measure size                         sizes of out/ against the budget, SHA-256 of each download
 *   bun run measure idle  [--app <path>] [--idle 60]
 *   bun run measure cold  [--app <path>] [--warm 10]
 *   bun run measure all   [--app <path>]
 *   bun run measure bench --work <folder> [--tall <mp4>] [--formats <16x9>,<9x16>,<1x1>]
 *                         [--prototype <folder>] [--only <target>,…] [--runs 3]
 *
 * `bench` measures the screening room in the built app, and the prototype beside it, with no window on
 * screen (bench.ts). Films are read from the paths given and copied or encoded under --work.
 *
 * Measure the installed app: pass `--app /Applications/Framevise.app`. Every launch makes the app the
 * default `framevise://` handler, so measuring the default, the build in out/, points the scheme at a folder
 * that a rebuild or a removed worktree takes away. `size` launches nothing and is safe on out/.
 * `cold` counts its first launch as a cold start only when it runs straight after a reboot: the row says how
 * long after boot it ran.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { bundleInfo } from "./app.ts";
import { bench } from "./bench.ts";
import { launchRows, measureLaunches } from "./cold-start.ts";
import { idleRows, measureIdle } from "./footprint.ts";
import { measureSizes, sizeRows } from "./size.ts";

const DESKTOP = resolve(import.meta.dirname, "../..");
const OUT = resolve(DESKTOP, "out");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    app: { type: "string", default: resolve(OUT, "mac-arm64/Framevise.app") },
    idle: { type: "string", default: "60" },
    warm: { type: "string", default: "10" },
    work: { type: "string" },
    tall: { type: "string" },
    formats: { type: "string" },
    prototype: { type: "string" },
    only: { type: "string" },
    runs: { type: "string", default: "3" },
  },
});
const what = positionals[0] ?? "all";
if (what === "bench") {
  if (!values.work) {
    console.error("bench needs --work <folder>: films are copied and encoded there");
    process.exit(2);
  }
  const measured = await bench({
    work: resolve(values.work),
    runs: Number(values.runs),
    ...(values.tall ? { tall: resolve(values.tall) } : {}),
    ...(values.formats ? { formats: values.formats.split(",").map((f) => resolve(f)) } : {}),
    ...(values.prototype ? { prototype: resolve(values.prototype) } : {}),
    ...(values.only ? { only: values.only.split(",") } : {}),
  }).catch((error: unknown) => {
    console.error((error as Error).message);
    process.exit(2);
  });
  process.exit(measured ? 0 : 1);
}
if (!["size", "idle", "cold", "all"].includes(what)) {
  console.error(`unknown measure "${what}": use size, idle, cold, all or bench`);
  console.error(
    "measure the installed app: --app /Applications/Framevise.app (a launch claims framevise://)",
  );
  process.exit(2);
}

const app = resolve(values.app);
const bundle = bundleInfo(app);
const rows = [
  `${bundle.bundleId} ${bundle.version} · ${app}`,
  "",
  "| Measure | Value | Budget |",
  "|---|---|---|",
];
if (what === "size" || what === "all") rows.push(...sizeRows(await measureSizes(OUT, app)));
if (what === "idle" || what === "all") {
  rows.push(...idleRows(await measureIdle(app, bundle, Number(values.idle))));
}
if (what === "cold" || what === "all") {
  rows.push(...launchRows(await measureLaunches(app, bundle, Number(values.warm))));
}
console.log(rows.join("\n"));
