/**
 * A page of the film in a running browser: how it is started and asked, what the page still waits
 * for, and the sentence for each way it may end. No wait is without a limit.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { said as shownText } from "../../client/registry.ts";
import type { Exec } from "../../media/exec.ts";
import { pageScript } from "../fonts/page.ts";
import { launch } from "./chrome.ts";
import { type Denied, HOME, pageGate } from "./gate.ts";
import { IN_PAGE, type PageFault } from "./in-page.ts";
import { connect, type Protocol, type Said } from "./protocol.ts";

/** Why a page was not drawn; its message is the sentence for a person. */
export class PageStopped extends Error {}

/** The browser, or the connection to it, ended with nothing said by the page: worth one more try. */
export class BrowserGone extends Error {}

/** The browser or the chip gave up while it drew the page; a film tries that once more. */
export class GaveUp extends PageStopped {
  /** What happened, without what to do about it. */
  readonly what: string;
  constructor(what: string, mend: string) {
    super(`${what}: ${mend}`);
    this.what = what;
  }
}

/** How long the page may take to be ready, and then for each picture. */
const PICTURE_MS = 60_000;

/** How soon a browser that ended is known to have: only then is a lost connection itself the news. */
const ENDED_MS = 2_000;

/** Where a drawing stands before it has drawn anything. */
export const AT_START = "before its first picture";

export interface Opening {
  /** The page's own copy of the project: the browser can read all of it and nothing else. */
  root: string;
  w: number;
  h: number;
  /** A folder to work in; nothing is left there. */
  work: string;
  chrome: string;
  limits?: { noPictureMs?: number } | undefined;
  /** What the gate gives at `STAGE_PAGE`. */
  stage?: string;
  /** Resolves once the browser may start, where `exec` has it wait for its turn. */
  turn?: Promise<void> | undefined;
  /** Puts a file into the copy once the page asks for it, where it is not made whole at first. */
  fetch?: (name: string) => void;
}

/** A browser at work, with one page in it. */
export interface OpenPage {
  /** Where the drawing stands, in the words of a sentence: "at second 1.5". */
  at: string;
  /** Asks the browser for one thing about the page. */
  send: Protocol["send"];
  /** What an expression gives in the page, awaited; a fault it gives is thrown as its sentence. */
  // biome-ignore lint/suspicious/noExplicitAny: the page's own answers, read where they are used.
  ask(expression: string): Promise<any>;
  /** Waits for a step until something breaks; one that takes the whole limit is `stuck`. */
  within<T>(step: Promise<T>, stuck: () => string | Error): Promise<T>;
  /** What to say of a page that stood still while it was asked for `look`. */
  still(look: string): () => string;
  /**
   * Hears which picture is begun, where the page can tell (`TELL`): whether it is a new one, for
   * which the limit of the step under way then begins anew.
   */
  begun: (picture: number) => boolean;
  /** Waits until the page has all it asked for; whether it asked since this was last called. */
  answered(): Promise<boolean>;
  /** Goes to a page of the copy, or to the stage, and waits until it is loaded. */
  load(page: string): Promise<void>;
  /** Opens a page of the copy and waits until it is ready. */
  open(page: string): Promise<void>;
  /** Draws a second and waits until all it shows is there; `text` is told to the page. */
  draw(second: number, text: boolean): Promise<void>;
  /** The files of the copy the page has read so far, by their paths in it. */
  read(): string[];
  /** The browser's own picture of the page, as a PNG. */
  screenshot(): Promise<Buffer>;
}

/** A browser that was started, until it is closed. */
export interface Running {
  page: OpenPage;
  /** Rejects, with what is to be said, once anything breaks the page or the browser. */
  broken: Promise<never>;
  close(): Promise<void>;
}

/** Runs `use` with a browser of its own, which is gone when this ends, however it does. */
export async function inBrowser<T>(
  opening: Opening,
  exec: Exec,
  use: (page: OpenPage) => Promise<T>,
): Promise<T> {
  const { page, broken, close } = await startBrowser(opening, exec);
  try {
    // Whatever `use` waits for, what breaks the browser ends it.
    return await Promise.race([use(page), broken]);
  } finally {
    await close();
  }
}

/** Starts a browser with an empty page; one that does not come about leaves nothing. */
export async function startBrowser(
  { root, w, h, work, chrome, limits, stage, turn, fetch }: Opening,
  exec: Exec,
): Promise<Running> {
  let at = AT_START;
  // The first thing that goes wrong is the one to tell: the others follow from it.
  let fail: (e: Error) => void = () => {};
  const broken = new Promise<never>((_, no) => {
    fail = no;
  });
  broken.catch(() => {});
  const stop = (sentence: string) => fail(new PageStopped(sentence));
  const limitMs = limits?.noPictureMs ?? PICTURE_MS;
  /** Gives the step under way its whole limit again. */
  let rewind = () => {};
  const within: OpenPage["within"] = async (step, stuck) => {
    let timer: ReturnType<typeof setTimeout>;
    rewind = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const why = stuck();
        fail(typeof why === "string" ? new PageStopped(why) : why);
      }, limitMs);
    };
    rewind();
    return Promise.race([step, broken]).finally(() => clearTimeout(timer));
  };

  const still = (look: string) => () =>
    `the page stood still for ${limitMs / 1000} s ${at}: look for a loop that never ends, or a ` +
    `${look} that never settles`;

  const profile = mkdtempSync(join(work, "profile-"));
  const fetched = (name: string) => {
    try {
      fetch?.(name);
    } catch (e) {
      fail(e as Error);
    }
  };
  const gate = await pageGate(root, (what) => stop(deniedSentence(what, at)), stage, fetched);
  const browser = launch(
    { chrome, profile, gate: gate.port, w, h, films: stage !== undefined },
    exec,
  );
  const ended = new AbortController();
  void browser.exited.then(({ error, code, signal, stderr }) => {
    ended.abort();
    const cause = `${signal ?? `exit ${code}`}; ${stderr.trim() || "it said nothing"}`;
    // Stopped from outside: that is no fault of the page, and there is nothing to try again.
    fail(
      error ? new Error(error) : new BrowserGone(`the browser closed by itself ${at}`, { cause }),
    );
  });
  const requests = openRequests();
  let loaded = () => {};
  const heard = (said: Said) => {
    requests.heard(said);
    if (said.method === "Page.loadEventFired") loaded();
    if (said.method === "Runtime.bindingCalled" && page?.begun(Number(said.params.payload))) {
      rewind();
    }
    if (said.method === "Runtime.exceptionThrown") {
      stop(scriptSentence(said.params.exceptionDetails, at));
    }
    if (said.method === "Inspector.targetCrashed") {
      fail(
        new GaveUp(
          `the page crashed the browser ${at}`,
          "it may need too much memory, so make it lighter",
        ),
      );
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
  let ask = () => {};
  const close = async () => {
    ask();
    await browser.stop();
    gate.close();
    discard(profile);
  };
  let page: OpenPage | undefined;
  try {
    if (turn) await Promise.race([turn, broken]);
    const { send, ask: asked } = await within(
      connect(profile, ended.signal, heard, lost).then((talk) => {
        // Some callers' way to run programs knows no stop: the browser is asked as well.
        ask = () => void talk.send("Browser.close").catch(() => {});
        return blankPage(talk, w, h, () => at);
      }),
      // Nothing of the page was asked for yet: a part of the browser died, or this Mac is busy.
      () => new BrowserGone(`the browser did not start in ${limitMs / 1000} s`),
    );
    const askPage: OpenPage["ask"] = async (expression) => {
      const answer = await asked(expression);
      if (answer?.fault) throw faulty(answer, at);
      return answer;
    };
    const load = async (name: string) => {
      const there = new Promise<void>((done) => {
        loaded = done;
      });
      await send("Page.navigate", { url: addressOf(name) });
      await there;
    };
    page = {
      get at() {
        return at;
      },
      set at(now) {
        at = now;
      },
      send,
      ask: askPage,
      within,
      still,
      begun: () => false,
      answered: requests.done,
      load,
      read: () => [...gate.read],
      async open(name) {
        const ready = async () => {
          await load(name);
          await askPage("__fvPage.ready()");
          await requests.done();
        };
        await within(ready(), still("window.ready"));
      },
      async draw(second, text) {
        const draw = () => askPage(`__fvPage.draw(${second}, ${text})`);
        await draw();
        // What the page only now asked for is not in what it drew, however soon it came.
        if (await requests.done()) await draw();
      },
      async screenshot() {
        const { data } = await send("Page.captureScreenshot", {
          ...{ format: "png", captureBeyondViewport: false, optimizeForSpeed: true },
        });
        return Buffer.from(data, "base64");
      },
    };
    return { page, broken, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** Removes a folder the ending browser may still be writing in. */
export function discard(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 10 });
  } catch {}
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
        throw new PageStopped(goneSentence(at()));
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

/** A second as a sentence names it. */
export const secondOf = (second: number) => `second ${Number(second.toFixed(2))}`;

/** The address of a page of the copy. */
export const addressOf = (page: string) => HOME + page.split("/").map(encodeURIComponent).join("/");

const CONTRACT = "a page sets window.ready (a promise) and window.draw(second), so add it";

/** A fault the page told, as what ends its drawing. */
function faulty(told: PageFault, at: string): PageStopped {
  switch (told.fault) {
    case "chip":
      return new GaveUp(
        `the graphics chip gave up on the page's 3D ${at}`,
        "try again, and if it happens again make that 3D lighter",
      );
    case "paint":
      return new GaveUp(
        `the browser could not paint the page ${at} (${shownText(told.name)})`,
        "try again",
      );
    case "packing":
      return new GaveUp(`the video chip gave up ${at} (${shownText(told.name)})`, "try again");
    default:
      return new PageStopped(faultSentence(told, at));
  }
}

const goneSentence = (at: string) =>
  `the page went to another address or loaded itself anew ${at}: take out what does that`;

function faultSentence(
  told: Exclude<PageFault, { fault: "chip" | "paint" | "packing" }>,
  at: string,
): string {
  switch (told.fault) {
    case "gone":
      return goneSentence(at);
    case "size":
      return (
        "Chrome cannot pack a video of this size on this Mac: give the format another size in " +
        "film.json, such as 1080 x 1920"
      );
    case "late":
      return (
        `the page asks for ${shownText(told.name.replace(HOME, ""))} only when it is to be seen, ` +
        `at ${secondOf(told.second)}, so the film would be without it for a moment: have ` +
        "window.ready wait until it is loaded"
      );
    case "ready":
      return `the page has no window.ready, seen ${at}: ${CONTRACT}`;
    case "draw":
      return `the page has no window.draw, seen ${at}: ${CONTRACT}`;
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
