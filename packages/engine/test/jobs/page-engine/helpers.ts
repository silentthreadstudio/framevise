/** Shared pieces of the suites that draw new pages in the real browser. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { DEFAULT_PAGE_VERSION } from "@framevise/spec";
import { chromeFor } from "../../../src/jobs/page-engine/chrome.ts";
import { type DrawnPage, drawPage, type PageDrawing } from "../../../src/jobs/page-engine/draw.ts";
import { type Exec, localExec } from "../../../src/media/exec.ts";
import { frames } from "../../../src/media/measure.ts";
import { holdGpu } from "../../helpers/gpu-lock.ts";
import { type Timers, timersOf } from "../../helpers/timers.ts";

export const VERSION = DEFAULT_PAGE_VERSION;
const chrome = chromeFor(VERSION);
export const CHROME = typeof chrome === "string" ? chrome : "";

/** Options of a test that needs the browser: skipped, and saying so, where it is absent. */
export const real = { timeout: 330_000, skip: typeof chrome === "string" ? false : chrome.why };

/** A virtual Mac, as GitHub's are, has no video chip that Chrome packs a video with. */
const virtual = () =>
  spawnSync("sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).stdout?.trim() === "1";

/** Options of a test that films: skipped, and saying so, also on a virtual Mac. */
export const onChip = {
  ...real,
  skip: real.skip || (virtual() ? "a virtual Mac has no video chip" : false),
};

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
      ...{
        ...SIZE,
        fps: 30,
        seconds: [1],
        unpaint: "none",
        scratch,
      },
      ...given,
    },
    exec,
  );
}

/** What is wrong after second 1.2, the page's script, and its sentence for the second it shows. */
export const FAULTS: [name: string, script: string, says: (second: string) => RegExp][] = [
  [
    "an error in draw",
    `window.draw = (t) => {
  if (t > 1.2) nothing.here();
};`,
    (at) =>
      new RegExp(
        `^the page's script failed at second ${at} \\(index\\.html, line 9\\): ReferenceError: nothing is not defined\\. Mend`,
      ),
  ],
  [
    "an error in a timer",
    `window.draw = (t) => {
  if (t > 1.2) setTimeout(() => { throw Error("oh no"); }, 0);
};`,
    (at) =>
      new RegExp(
        `^the page's script failed at second ${at} \\(index\\.html, line 9\\): oh no\\. Mend`,
      ),
  ],
  [
    "an error in ready",
    "window.ready = Promise.reject(Error(location.href + ' is broken')); window.draw = () => {};",
    () =>
      /^the page's script failed before its first picture \(index\.html, line 8\): index\.html is broken\./,
  ],
  [
    "a script that is no script",
    "let x = ;",
    () =>
      /^the page's script failed before its first picture \(index\.html, line 8\): SyntaxError: /,
  ],
  ["no draw", "", () => /^the page has no window\.draw, seen before its first picture: .*add it$/],
  [
    "no ready",
    "delete window.ready; window.draw = () => {};",
    () => /^the page has no window\.ready, seen before its first picture: .*add it$/,
  ],
  [
    "a font file that is not there",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Gone'; };",
    (at) =>
      new RegExp(
        `^the page asks for fonts/gone\\.ttf at second ${at}, which is not in the film: put the file there`,
      ),
  ],
  [
    "a font file that is no font",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Junk'; };",
    (at) =>
      new RegExp(`^the font Junk could not be read at second ${at}: put a whole font file there$`),
  ],
  [
    "a font that is nowhere",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Nowhere Sans, Arial'; };",
    (at) =>
      new RegExp(
        `^the font Nowhere Sans is neither in the film nor on this Mac, seen at second ${at}: put its file`,
      ),
  ],
  [
    "a picture that is no picture",
    "window.draw = (t) => { if (t > 1.2 && !window.b) a.innerHTML = '<img id=b src=junk.png>'; };",
    (at) =>
      new RegExp(
        `^the picture junk\\.png could not be shown at second ${at}: put a whole file there$`,
      ),
  ],
  [
    "a clip that is no clip",
    "window.draw = (t) => { if (t > 1.2 && !window.b) a.innerHTML = '<video id=b src=junk.mp4></video>'; };",
    (at) =>
      new RegExp(
        `^the clip junk\\.mp4 could not be shown at second ${at}: put a whole file there$`,
      ),
  ],
  [
    "an address outside",
    "window.draw = (t) => { if (t > 1.2) { new Image().src = 'https://example.com/a.png'; return new Promise(() => {}); } };",
    (at) =>
      new RegExp(
        `^the page asks for something at example\\.com at second ${at}, and a page reaches nothing outside its film`,
      ),
  ],
  [
    "a chip that gives up",
    `const g = a.appendChild(document.createElement("canvas")).getContext("webgl2");
window.draw = (t) => { if (t > 1.2) g.getExtension("WEBGL_lose_context").loseContext(); };`,
    (at) => new RegExp(`^the graphics chip gave up on the page's 3D at second ${at}: try again`),
  ],
  [
    "a page that goes away",
    "window.draw = (t) => { if (t > 1.2) { location.href = 'other.html'; return new Promise(() => {}); } };",
    (at) =>
      new RegExp(
        `^the page went to another address or loaded itself anew at second ${at}: take out what does that$`,
      ),
  ],
  ...["alert", "confirm", "prompt"].map((dialog): (typeof FAULTS)[number] => [
    `a dialog, ${dialog}`,
    `window.draw = (t) => { if (t > 1.2) ${dialog}("Go on?"); };`,
    (at) =>
      new RegExp(
        `^the page opens a dialog \\(${dialog}\\) at second ${at}, and nobody is there to answer it: take it out$`,
      ),
  ]),
];

/** How long the engine gives its browser to start, a page to be ready and each picture. */
const STEP_MS = 60_000;

/**
 * Runs `run` with the engine's limit a short one from step `from` on, where its page hangs: the
 * steps before have all the time they need on this Mac. `run` is given the timers of that limit,
 * which tell how far the engine has come. An engine's steps are its browser's start, the page's
 * opening, its run-up, and then each picture.
 */
export async function hangingFrom<T>(from: number, run: (steps: Timers) => Promise<T>): Promise<T> {
  const steps = timersOf(STEP_MS, (nth) => nth >= from, 2_000);
  try {
    return await run(steps);
  } finally {
    steps.stop();
  }
}

/** The same, with no step that hangs: none is given up for its time. */
export const stepping = <T>(run: (steps: Timers) => Promise<T>) =>
  hangingFrom(Number.POSITIVE_INFINITY, run);

/** The step that draws the first second asked for. */
export const FIRST_PICTURE = 4;

/**
 * The same, where nothing comes back: the limit ends it, at this step of a drawing of 0.5 and 1.5 s
 * and of a film of ten pictures a second, whose middle is drawn first.
 */
export const HANGS: [...(typeof FAULTS)[number], step: { draw: number; film: number }][] = [
  [
    "a loop that never ends",
    "window.draw = (t) => { while (t > 1.2); };",
    (at) =>
      new RegExp(
        `^the page stood still for 60 s at second ${at}: look for a loop that never ends, or a window\\.draw that never settles$`,
      ),
    { draw: 5, film: 24 },
  ],
  [
    "a draw that never ends",
    "window.draw = (t) => t > 1.2 ? new Promise(() => {}) : 0;",
    (at) => new RegExp(`^the page stood still for 60 s at second ${at}: `),
    { draw: 5, film: 24 },
  ],
  [
    "a ready that never comes",
    "window.ready = new Promise(() => {}); window.draw = () => {};",
    () =>
      /^the page stood still for 60 s before its first picture: .*window\.ready that never settles$/,
    { draw: 2, film: 2 },
  ],
];

const OWN_FONTS =
  "@font-face { font-family: Gone; src: url(fonts/gone.ttf) } @font-face { font-family: Junk; src: url(junk.ttf) }";
/** The files of a project whose page has this script, and what the faults ask for. */
export const broken = (script: string) => ({
  "index.html": page(script, { css: OWN_FONTS }),
  "other.html": "elsewhere",
  "junk.ttf": "no font",
  "junk.png": "no picture",
  "junk.mp4": "no clip",
});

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
