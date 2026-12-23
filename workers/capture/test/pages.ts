/**
 * Small pages and takes of them, for the checks of navigation. The server answers after a wait of
 * its own, so that a frame that depends on it differs from take to take.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { chromium } from "playwright-core";
import type { Tape, TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import { capture, INSTALL_HINT } from "../src/capture.ts";

export const skip = await chromium.launch().then(
  (browser) => browser.close().then(() => false as const),
  (error) => {
    if (String(error).includes("Executable doesn't exist")) return INSTALL_HINT;
    throw error;
  },
);

const scratch = mkdtempSync(join(tmpdir(), "capture-navigate-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const tape = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures", "debounce", "tape.json"), "utf8"),
) as Tape;

/** A page with one large thing to click, of the given colour. */
export const html = (body: string, colour = "#fff") =>
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:${colour}}
a,button,input{display:block;width:200px;height:60px;font-size:30px}</style>${body}`;

export const click = (selector: string): TapeStep[] => [
  { do: "move", to: { page: selector }, ms: 100 },
  { do: "click" },
  { do: "hold", ms: 200 },
];

/** Answers every document and `/r?`, after a wait no two takes share. */
export const SLOW = `export async function fetch(request) {
  await new Promise((done) => setTimeout(done, Math.random() * 400));
  const { pathname } = new URL(request.url);
  if (request.method === "POST") {
    const sent = (await request.formData()).get("a");
    const said = JSON.stringify(sent);
    return new Response("<body style='margin:0;background:#247'><script>fetch('/r?'+" +
      "encodeURIComponent(" + JSON.stringify(said) + "))</script>",
      { headers: { "content-type": "text/html" } });
  }
  if (pathname === "/moved") return new Response(null, { status: 302, headers: { location: "/two.html" } });
  return new Response("ok");
}`;

/** Answers as `routes` say, after a wait no two takes share. */
export const server = (routes: string) => `const html = (body, status = 200, more = {}) =>
  new Response(body, { status, headers: { "content-type": "text/html", ...more } });
export async function fetch(request) {
  await new Promise((done) => setTimeout(done, Math.random() * 300));
  const { pathname } = new URL(request.url);
  ${routes}
  return new Response("ok");
}`;

export interface Logged {
  id: string;
  kind: string;
  t: number;
  frame: number;
  method?: string;
  url?: string;
  request?: string;
  outcome?: string;
  status?: number;
  shown?: string;
}

let apps = 0;
export function app(files: Record<string, string>) {
  const folder = join(scratch, `app-${++apps}`);
  mkdirSync(folder);
  const all = { "main.js": "// the editor's file\n", "server.mjs": SLOW, ...files };
  for (const [name, text] of Object.entries(all)) writeFileSync(join(folder, name), text);
  return folder;
}

export async function record(folder: string, steps: TapeStep[], more: Partial<Tape> = {}) {
  const out = await capture({
    tape: {
      ...tape,
      scale: 1,
      editor: { ...tape.editor, file: "main.js" },
      limitMs: 30_000,
      steps: [{ do: "hold", ms: 100 }, ...steps],
      ...more,
    },
    app: folder,
    outDir: mkdtempSync(join(scratch, "out-")),
  });
  const events = JSON.parse(readFileSync(out.events, "utf8")) as Logged[];
  const meta = JSON.parse(readFileSync(out.meta, "utf8"));
  const frame = (f: number) =>
    readFileSync(join(out.frames, `f${String(f).padStart(5, "0")}.jpg`)).toString("base64");
  return {
    events,
    frame,
    frames: out.frameCount,
    errors: meta.pageErrors as string[],
    hashes: meta.hashes as { frames: string; events: string },
    notShown: meta.notShown as string[] | undefined,
    navigations: events.filter((e) => e.kind === "navigate").map((e) => [e.method, e.url]),
    /** What the pages sent to `/r?`, in order. */
    said: events.flatMap(({ url }) =>
      url?.startsWith("/r?") ? [JSON.parse(decodeURIComponent(url.slice(3)))] : [],
    ),
  };
}

/**
 * Takes over a server that answers when it likes: they must all be one take. One after another, as
 * the files of checks run side by side already: more browsers at once than the machine has cores
 * push a step past its limit.
 */
export async function same(
  files: Record<string, string>,
  steps: TapeStep[],
  more: Partial<Tape> = {},
  count = 2,
) {
  const folder = app(files);
  const takes: Awaited<ReturnType<typeof record>>[] = [];
  while (takes.length < count) {
    takes.push(await record(folder, steps, more));
  }
  const [first] = takes as [(typeof takes)[number]];
  for (const next of takes) assert.deepEqual(next.hashes, first.hashes);
  assert.deepEqual(first.errors, []);
  return first;
}

export const say = (value: string) => `fetch("/r?" + encodeURIComponent(JSON.stringify(${value})))`;

export const TAKES = 8;
export const hold = (ms: number): TapeStep => ({ do: "hold", ms });
export const enter = (text: string): TapeStep => ({ do: "type", text: `${text}\n` });
export const visit = [...click("#go"), hold(600)];
export const BLACK = html("two", "#000");
export const link = (href: string, more = "") => `<a id="go" href="${href}" ${more}>go</a>`;
export const button = (on: string, more = "") =>
  `<button id="go">go</button>${more}<script>go.onclick = async () => { ${on} };</script>`;
/** Says `what` and repaints: a frame shows that the page went on. */
export const done = (what: string) => `document.body.style.background = "#247"; ${say(what)}`;

export const recorded = (
  files: Record<string, string>,
  steps: TapeStep[] = visit,
  more: Partial<Tape> = {},
) => same({ "two.html": BLACK, "server.mjs": server(""), ...files }, steps, more, TAKES);

export const DATA = `if (pathname === "/data") return new Response("data");`;

/**
 * Every document comes as long after its click as every other: a step of the clock taken before
 * the browser has named the navigation shows here, also when all the takes have it.
 */
export const assertSameLag = (events: { kind: string; t: number }[]) => {
  let clicked = 0;
  const lags: string[] = [];
  for (const { kind, t } of events) {
    if (kind === "click") clicked = t;
    if (kind === "navigate") lags.push((t - clicked).toFixed(3));
  }
  assert.equal(new Set(lags).size, 1, lags.join(" "));
};
