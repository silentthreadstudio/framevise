/** Shared pieces of the suites that draw new pages in the real browser. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { DEFAULT_PAGE_VERSION } from "@framevise/spec";
import { chromeFor } from "../../../src/jobs/page-engine/chrome.ts";
import { type DrawnPage, drawPage, type PageDrawing } from "../../../src/jobs/page-engine/draw.ts";
import { type Exec, localExec } from "../../../src/media/exec.ts";
import { frames } from "../../../src/media/measure.ts";
import { holdGpu } from "../../e2e/hashmap/gpu-lock.ts";

export const VERSION = DEFAULT_PAGE_VERSION;
const chrome = chromeFor(VERSION);
export const CHROME = typeof chrome === "string" ? chrome : "";

/** Options of a test that needs the browser: skipped, and saying so, where it is absent. */
export const real = { timeout: 330_000, skip: typeof chrome === "string" ? false : chrome.why };

/** The size of the test pages. */
export const SIZE = { w: 320, h: 240 };

/** Runs `draws` in one slot of the GPU lock, or skips the test when the slots stay busy. */
export async function onGpu(t: TestContext, draws: () => Promise<void>): Promise<void> {
  let release: () => void;
  try {
    release = await holdGpu({ waitMs: 300_000 });
  } catch (e) {
    t.skip(`not drawn: ${(e as Error).message}`);
    return;
  }
  try {
    await draws();
  } finally {
    release();
  }
}

/** A page with one line, `a`, whose `script` sets what a page has to set. */
export const page = (script: string, { css = "", body = "" } = {}) =>
  `<!doctype html><meta charset="utf-8"><title>page</title>
<style>${css}
body { margin: 0; background: #204060; color: #fff; font: 40px Arial }</style>
<p id="a">start</p>${body}
<script>
const a = document.getElementById("a");
window.ready = Promise.resolve();
${script}
</script>`;

/** A new folder of its own in `dir` that holds these files. */
export function project(dir: string, files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(dir, "project-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

/** Draws `index.html` of a new project of these files. */
export function draw(
  dir: string,
  files: Record<string, string | Buffer>,
  { exec = localExec, ...given }: Partial<PageDrawing> & { exec?: Exec } = {},
): Promise<(DrawnPage | { why: string })[]> {
  const scratch = join(dir, "work");
  return drawPage(
    {
      ...{ root: given.root ?? project(dir, files), page: "index.html", version: VERSION },
      ...{ ...SIZE, seconds: [1], unpaint: "none", scratch, limits: { noPictureMs: 20_000 } },
      ...given,
    },
    exec,
  );
}

/** The words of a page's line `a`, as its list gives them; or why it was not drawn. */
export const words = (p: DrawnPage | { why: string } | undefined) =>
  !p || "why" in p ? p : p.elements.find((e) => e.kind === "text")?.label;

/** The colour of a pixel of a drawn page. */
export async function colourAt(dir: string, p: DrawnPage | undefined, x: number, y: number) {
  if (!p || "why" in p) throw new Error(`not drawn: ${JSON.stringify(p)}`);
  const file = join(dir, "picture.png");
  writeFileSync(file, p.png);
  const picture = await frames(file, [0]);
  try {
    const at = (y * picture.w + x) * 3;
    return [...picture.read(0).subarray(at, at + 3)];
  } finally {
    picture.close();
  }
}

/** The browsers working below `dir`, with the processes they started that name it. */
export function browsersOf(dir: string): { pid: number; type: string }[] {
  const all = execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,command="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  const lines = all.split("\n").flatMap((line) => {
    const [, pid, parent, command = ""] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
    return pid && command.startsWith(CHROME)
      ? [{ pid: Number(pid), parent: Number(parent), command }]
      : [];
  });
  const own = lines.filter(({ command }) => command.includes(dir));
  const pids = new Set(own.map(({ pid }) => pid));
  return [...own, ...lines.filter((l) => pids.has(l.parent) && !pids.has(l.pid))].map(
    ({ pid, command }) => ({ pid, type: /--type=(\S+)/.exec(command)?.[1] ?? "browser" }),
  );
}
