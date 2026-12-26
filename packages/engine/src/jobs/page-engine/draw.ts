/**
 * Draws seconds of a new page: plain HTML that sets `window.ready` (a promise) and
 * `window.draw(second)`. Each picture is the browser's own screenshot, drawn by the graphics chip
 * as the film is, and drawn twice in two browsers: a chip, a clock or a dice throw in the page may
 * make the second one another, and nothing can then be told from either.
 *
 * A page that does not draw ends in one sentence for a person (`PageStopped`): what happened, at
 * which second, and what to do. No wait is without a limit.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DETERMINISM_TOLERANCE } from "../../checks/determinism.ts";
import { said as shownText } from "../../client/registry.ts";
import type { Exec } from "../../media/exec.ts";
import { imageDiff } from "../../media/measure.ts";
import { pageScript } from "../fonts/page.ts";
import { chromeFor, launch } from "./chrome.ts";
import type { PageElement } from "./elements.ts";
import { type Denied, HOME, pageGate } from "./gate.ts";
import { IN_PAGE, type PageFault } from "./in-page.ts";
import { connect, type Protocol, type Said } from "./protocol.ts";

/** Why a page was not drawn; its message is the sentence for a person. */
export class PageStopped extends Error {}

/** The browser, or the connection to it, ended with nothing said by the page: worth one more try. */
class BrowserGone extends Error {}

/** How long the page may take to be ready, and then for each picture. */
const PICTURE_MS = 60_000;

/** How soon a browser that ended is known to have: only then is a lost connection itself the news. */
const ENDED_MS = 2_000;

export interface PageDrawing {
  /** The page's own copy of the project: the browser can read all of it and nothing else. */
  root: string;
  /** The page in it, already unpainted. */
  page: string;
  /** The version of new pages the film pins. */
  version: string;
  w: number;
  h: number;
  seconds: readonly number[];
  /** What was unpainted: a page that draws its letters on a canvas is told to leave them out. */
  unpaint: "text" | "shapes" | "pictures" | "none";
  /** A folder to work in; nothing is left there. */
  scratch: string;
  limits?: { noPictureMs?: number };
}

export interface DrawnPage {
  png: Buffer;
  elements: PageElement[];
}

/** The pictures of `seconds`, in their order; or why one cannot be trusted. */
export async function drawPage(
  drawing: PageDrawing,
  exec: Exec,
): Promise<(DrawnPage | { why: string })[]> {
  const chrome = chromeFor(drawing.version);
  if (typeof chrome !== "string") throw new PageStopped(chrome.why);
  // A page may build on what it drew before, so time only goes forward.
  const seconds = [...new Set(drawing.seconds)].sort((a, b) => a - b);
  mkdirSync(drawing.scratch, { recursive: true });
  const work = mkdtempSync(join(drawing.scratch, "browser-"));
  try {
    const draw = () => drawnOnce({ ...drawing, seconds }, chrome, work, exec);
    const first = await draw();
    const second = await draw();
    const out = new Map<number, DrawnPage | { why: string }>();
    for (const [i, at] of seconds.entries()) {
      const [a, b] = [first[i], second[i]] as [DrawnPage, DrawnPage];
      const same = await alike(a.png, b.png, work, exec);
      out.set(at, same ? a : { why: "it came out different when drawn a second time" });
    }
    return drawing.seconds.map((at) => out.get(at) as DrawnPage);
  } finally {
    discard(work);
  }
}

/** Whether two pictures are one, but for what the chip may round otherwise at an edge. */
async function alike(a: Buffer, b: Buffer, work: string, exec: Exec): Promise<boolean> {
  if (a.equals(b)) return true;
  const files = [join(work, "a.png"), join(work, "b.png")] as const;
  writeFileSync(files[0], a);
  writeFileSync(files[1], b);
  const { maxDelta, ssim } = await imageDiff(...files, exec);
  return maxDelta <= DETERMINISM_TOLERANCE.maxDelta && ssim >= DETERMINISM_TOLERANCE.ssim;
}

/** Removes a folder the ending browser may still be writing in. */
function discard(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 10 });
  } catch {}
}

/** All the pictures from one browser; from a second when the first closed by itself. */
async function drawnOnce(
  drawing: PageDrawing,
  chrome: string,
  work: string,
  exec: Exec,
): Promise<DrawnPage[]> {
  try {
    return await inBrowser(drawing, chrome, work, exec);
  } catch (e) {
    if (!(e instanceof BrowserGone)) throw e;
  }
  try {
    return await inBrowser(drawing, chrome, work, exec);
  } catch (e) {
    if (!(e instanceof BrowserGone)) throw e;
    throw new PageStopped(
      `${e.message}, twice: try again, and if it stays so, make the page lighter or close other programs`,
    );
  }
}

async function inBrowser(
  { root, page, w, h, seconds, unpaint, limits }: PageDrawing,
  chrome: string,
  work: string,
  exec: Exec,
): Promise<DrawnPage[]> {
  let at = "before its first picture";
  // The first thing that goes wrong is the one to tell: the others follow from it.
  let fail: (e: Error) => void = () => {};
  const broken = new Promise<never>((_, no) => {
    fail = no;
  });
  broken.catch(() => {});
  const stop = (sentence: string) => fail(new PageStopped(sentence));
  const limitMs = limits?.noPictureMs ?? PICTURE_MS;
  /** Waits for a step until something breaks; one that takes the whole limit is `stuck`. */
  const within = async <T>(step: Promise<T>, stuck: () => string): Promise<T> => {
    const timer = setTimeout(() => stop(stuck()), limitMs);
    return Promise.race([step, broken]).finally(() => clearTimeout(timer));
  };

  const still = (look: string) => () =>
    `the page stood still for ${limitMs / 1000} s ${at}: look for a loop that never ends, or a ` +
    `${look} that never settles`;

  const profile = mkdtempSync(join(work, "profile-"));
  const gate = await pageGate(root, (what) => stop(deniedSentence(what, at)));
  const browser = launch({ chrome, profile, gate: gate.port, w, h }, exec);
  const ended = new AbortController();
  void browser.exited.then(({ error }) => {
    ended.abort();
    // Stopped from outside: that is no fault of the page, and there is nothing to try again.
    fail(error ? new Error(error) : new BrowserGone(`the browser closed by itself ${at}`));
  });
  const requests = openRequests();
  let loaded = () => {};
  const load = new Promise<void>((done) => {
    loaded = done;
  });
  const heard = (said: Said) => {
    requests.heard(said);
    if (said.method === "Page.loadEventFired") loaded();
    if (said.method === "Runtime.exceptionThrown") {
      stop(scriptSentence(said.params.exceptionDetails, at));
    }
    if (said.method === "Inspector.targetCrashed") {
      stop(`the page crashed the browser ${at}: it may need too much memory, so make it lighter`);
    }
    if (said.method === "Page.javascriptDialogOpening") {
      stop(
        `the page opens a dialog (${said.params.type}) ${at}, and nobody is there to answer it: ` +
          "take it out",
      );
    }
  };
  const lost = () => {
    const told = () => fail(new BrowserGone(`the connection to the browser broke off ${at}`));
    setTimeout(told, ENDED_MS).unref();
  };
  let close = () => {};
  try {
    const { send, ask } = await within(
      connect(profile, ended.signal, heard, lost).then((talk) => {
        // Some callers' way to run programs knows no stop: the browser is asked as well.
        close = () => void talk.send("Browser.close").catch(() => {});
        return blankPage(talk, w, h, () => at);
      }),
      () =>
        `the browser did not start in ${limitMs / 1000} s: try again when this Mac is less busy`,
    );
    const askPage = async (expression: string) => {
      const fault: PageFault | undefined = await ask(expression);
      if (fault) throw new PageStopped(faultSentence(fault, at));
    };
    const ready = async () => {
      await send("Page.navigate", {
        url: HOME + page.split("/").map(encodeURIComponent).join("/"),
      });
      await load;
      await askPage("__fvPage.ready()");
      await requests.done();
    };
    await within(ready(), still("window.ready"));

    const out: DrawnPage[] = [];
    for (const second of seconds) {
      at = `at second ${Number(second.toFixed(2))}`;
      const picture = async (): Promise<DrawnPage> => {
        const draw = () => askPage(`__fvPage.draw(${second}, ${unpaint !== "text"})`);
        await draw();
        // What the page only now asked for is not in what it drew, however soon it came.
        if (await requests.done()) await draw();
        const elements: PageElement[] = await ask(`__fvPage.list(${second})`);
        const { data } = await send("Page.captureScreenshot", {
          ...{ format: "png", captureBeyondViewport: false, optimizeForSpeed: true },
        });
        return { png: Buffer.from(data, "base64"), elements };
      };
      out.push(await within(picture(), still("window.draw")));
    }
    return out;
  } finally {
    close();
    await browser.stop();
    gate.close();
    discard(profile);
  }
}

/** An empty page of `w` x `h` with what framevise adds to every page, and how to ask it things. */
async function blankPage(talk: Protocol, w: number, h: number, at: () => string) {
  const { targetId } = await talk.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await talk.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method: string, params?: object) => talk.send(method, params, sessionId);
  await Promise.all([
    // This Chrome refuses downloads untold as well, so no test fails without this line.
    talk.send("Browser.setDownloadBehavior", { behavior: "deny" }),
    send("Page.enable"),
    send("Runtime.enable"),
    send("Network.enable"),
    send("Inspector.enable"),
    send("Emulation.setDeviceMetricsOverride", {
      ...{ width: w, height: h, deviceScaleFactor: 1, mobile: false },
    }),
    send("Page.addScriptToEvaluateOnNewDocument", { source: IN_PAGE }),
    send("Page.addScriptToEvaluateOnNewDocument", { source: pageScript() }),
  ]);
  return {
    send,
    /** What an expression gives in the page, awaited. */
    async ask(expression: string) {
      const asked = { expression, awaitPromise: true, returnByValue: true };
      const said = await send("Runtime.evaluate", asked).catch(() => {
        throw new PageStopped(
          `the page went to another address or loaded itself anew ${at()}: take out what does that`,
        );
      });
      if (said.exceptionDetails) {
        throw new PageStopped(scriptSentence(said.exceptionDetails, at()));
      }
      return said.result.value;
    },
  };
}

/** What the page asks for, and which of it has no answer yet. */
function openRequests() {
  const open = new Set<string>();
  let asked = false;
  let answered = () => {};
  return {
    heard({ method, params }: Said) {
      // A clip keeps its request open for as long as it stands there, as a stream of events does.
      if (
        method === "Network.requestWillBeSent" &&
        params.request.url.startsWith("http") &&
        !/^(Media|EventSource)$/.test(params.type)
      ) {
        asked = true;
        open.add(params.requestId);
      }
      if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
        open.delete(params.requestId);
        if (open.size === 0) answered();
      }
    },
    /** Waits until all is answered; whether anything was asked for since the last call. */
    async done(): Promise<boolean> {
      while (open.size > 0) {
        await new Promise<void>((done) => {
          answered = done;
        });
      }
      const since = asked;
      asked = false;
      return since;
    },
  };
}

const CONTRACT = "a page sets window.ready (a promise) and window.draw(second), so add it";

function faultSentence(told: PageFault, at: string): string {
  switch (told.fault) {
    case "ready":
      return `the page has no window.ready, seen ${at}: ${CONTRACT}`;
    case "draw":
      return `the page has no window.draw, seen ${at}: ${CONTRACT}`;
    case "chip":
      return (
        `the graphics chip gave up on the page's 3D ${at}: try again, and if it happens ` +
        "again make that 3D lighter"
      );
    case "no font":
      return (
        `the font ${shownText(told.name)} is neither in the film nor on this Mac, seen ${at}: ` +
        "put its file in the film and name it with @font-face"
      );
    case "font":
      return `the font ${shownText(told.name)} could not be read ${at}: put a whole font file there`;
    default: {
      const named = shownText(told.name.replace(HOME, "")) || "written into the page itself";
      return `the ${told.fault} ${named} could not be shown ${at}: put a whole file there`;
    }
  }
}

function deniedSentence(what: Denied, at: string): string {
  if ("outside" in what) {
    return (
      `the page asks for something at ${shownText(what.outside)} ${at}, and a page reaches ` +
      "nothing outside its film: put a copy in the film and use that"
    );
  }
  return (
    `the page asks for ${shownText(what.missing) || "a folder"} ${at}, which is not in the film: ` +
    "put the file there, or take out what asks for it"
  );
}

interface Thrown {
  text: string;
  url?: string;
  lineNumber: number;
  exception?: { description?: string; value?: unknown };
}

/** An error of the page's own script: its first line, and where in the film's file it is. */
function scriptSentence({ text, url, lineNumber, exception }: Thrown, at: string): string {
  const whole = exception?.description ?? String(exception?.value ?? text);
  const what = (whole.split("\n")[0] ?? "").replaceAll(HOME, "").replace(/^Error: /, "");
  const [, file = url?.startsWith(HOME) ? url.slice(HOME.length) : undefined, line] =
    new RegExp(`${HOME}([^\\s:)]+):(\\d+)`).exec(whole) ?? [];
  const where = file ? ` (${file}, line ${line ?? lineNumber + 1})` : "";
  return `the page's script failed ${at}${shownText(where)}: ${shownText(what)}. Mend the script`;
}
