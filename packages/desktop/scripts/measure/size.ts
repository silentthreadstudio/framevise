/** Sizes of the built `.app`, DMG and zip against ADR 004's budget, and the SHA-256 of each download. */
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { APP_BUDGET_MIB, mib, sha256File } from "./lib.ts";

export interface Sizes {
  app: { path: string; mib: number };
  downloads: { path: string; mib: number; sha256: string }[];
}

/** The installed size, as `du` counts it (allocated blocks, so it matches what Finder calls "on disk"). */
function duBytes(path: string): number {
  const kib = Number(execFileSync("du", ["-sk", path], { encoding: "utf8" }).split("\t")[0]);
  return kib * 1024;
}

/** `out` is electron-builder's output folder; `app` the `.app` it built there. */
export async function measureSizes(out: string, app: string): Promise<Sizes> {
  const downloads = readdirSync(out)
    .filter((name) => name.endsWith(".dmg") || name.endsWith(".zip"))
    .sort()
    .map((name) => join(out, name));
  if (downloads.length === 0)
    throw new Error(`no DMG or zip in ${out}: run \`bun run package\` first`);
  return {
    app: { path: app, mib: mib(duBytes(app)) },
    downloads: await Promise.all(
      downloads.map(async (path) => ({
        path,
        mib: mib(statSync(path).size),
        sha256: await sha256File(path),
      })),
    ),
  };
}

export function sizeRows(sizes: Sizes): string[] {
  const { app, downloads } = sizes;
  const verdict = app.mib <= APP_BUDGET_MIB ? "pass" : "over";
  return [
    `| \`.app\` (du, engine stub not included) | ${app.mib.toFixed(1)} MiB | ≤ ~${APP_BUDGET_MIB} MiB: ${verdict} |`,
    ...downloads.map(
      (d) => `| ${d.path.split("/").at(-1)} | ${d.mib.toFixed(1)} MiB | sha256 \`${d.sha256}\` |`,
    ),
  ];
}
