/**
 * The one address the recorded browser can reach. Every request is answered here, from the rig,
 * from Monaco's installed files, from the film's `app/` copy or from its `server.mjs`. A request
 * to anywhere else is aborted and remembered by address. The answer to a logged request is held
 * here until the take releases it, so that it arrives at a moment of the film's clock.
 */
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { BrowserContext, Request as PageRequest, Route } from "playwright-core";
import { within } from "./folders.ts";
import { type Answer, type Gate, ORIGIN } from "./gate.ts";
import { MARK } from "./init.ts";
import type { Document } from "./navigation.ts";
import { startServer } from "./server.ts";

export { ORIGIN };

/** Paths under this prefix are the rig's own; every other path belongs to the film's page. */
const RIG = "/_rig/";

const HERE = import.meta.dirname;
// Monaco's `exports` map hides its `min/` folder, so it is read by path.
export const PACKAGES = join(HERE, "..", "node_modules");
const MONACO = join(PACKAGES, "monaco-editor", "min");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};

export interface PageCall {
  method: string;
  /** Path and query: the origin is always the worker's. */
  url: string;
}

/** How a request ended. Aborted is the page's own cancel; failed is every other way to no answer. */
export type PageEnd = { outcome: "answered"; status: number } | { outcome: "failed" | "aborted" };

/** Statuses the browser follows to another address when the answer names one. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export interface SiteHooks {
  /** A fetch or XHR of the film's page leaves; returns the id it is logged under, if it is. */
  onCall(call: PageCall, sent: number): string | undefined;
  /** The request logged under `request` has ended: called once, however many redirects it took. */
  onEnd(request: string, end: PageEnd): void;
  onSave(text: string): void;
  /** The film's page asked for another document; it is answered once this resolves. */
  onDocument?(document: Document): Promise<void>;
}

/** Takes the recorder's mark off a request's headers, and returns what it says. */
export function unmark(headers: Headers): string | undefined {
  const accept = headers.get("accept")?.split(", ") ?? [];
  const last = accept.pop();
  if (!last?.startsWith(MARK)) return undefined;
  // The browser's own, when the page named none. An empty one of the page's stays empty.
  headers.set("accept", accept.length > 0 ? accept.join(", ") : "*/*");
  return last.slice(MARK.length);
}

/** A logged request whose answer is ready and not yet given to the page. */
export interface Held {
  /** The id it is logged under. */
  id: string;
  request: PageRequest;
  /** What the page's mark says, `sent-<n>` or `apart-<n>`; a web worker's request has none. */
  mark: string | undefined;
  release(): void;
}

export interface Site {
  /** The answers being held back. */
  held(): Held[];
  /** Whether the request logged under this id was a synchronous one, which is never held. */
  synchronous(id: string): boolean;
  /**
   * The page is about to be replaced. Call what this returns once it has been: what the old page
   * still waited for then ends as aborted, and is never given.
   */
  leaving(): () => void;
  /** Ends the thread `app/server.mjs` runs on. */
  close(): Promise<void>;
  /** Requests the page has sent and not finished reading. */
  pending(): number;
  /**
   * What has been outstanding for `ms` or longer: a call `server.mjs` has not answered, or else a
   * request of the page's that nothing here holds. A page that never stops asking has neither.
   */
  stuck(ms: number): { server: string | undefined; request: string | undefined };
  /** The first address outside the worker's own that was asked for, if any. */
  blocked(): string | undefined;
}

/** An answer's headers, each name once. Every cookie is kept, on a line of its own. */
function flatten(headers: Headers): Record<string, string> {
  const flat = Object.fromEntries(headers);
  const cookies = headers.getSetCookie();
  if (cookies.length > 0) flat["set-cookie"] = cookies.join("\n");
  return flat;
}

/** Which frame of the screen's a request for a document is for. */
function navigated(request: PageRequest): "screen" | "film" | undefined {
  if (!request.isNavigationRequest()) return undefined;
  try {
    const frame = request.frame();
    const screen = frame.page().mainFrame();
    if (frame.parentFrame() === screen) return "film";
    // Only a window that shows the rig is the take's screen.
    const rig = frame === screen && URL.parse(screen.url())?.pathname.startsWith(RIG);
    return rig ? "screen" : undefined;
  } catch {
    // A new window's first request is sent before the window has a frame.
    return undefined;
  }
}

/** The file `path` names inside `root`, or undefined when there is none or it leads outside. */
export function fileIn(root: string, path: string): string | undefined {
  let name = join(root, decodeURIComponent(path));
  if (existsSync(name) && statSync(name).isDirectory()) name = join(name, "index.html");
  if (!existsSync(name) || !statSync(name).isFile()) return undefined;
  return within(realpathSync(root), realpathSync(name)) ? name : undefined;
}

/** Reads a rig or Monaco file. Monaco's icon font is dropped from its stylesheet: it needs credit. */
function rigFile(path: string): { type: string; body: Buffer | string } | undefined {
  const file = path.startsWith("monaco/")
    ? fileIn(MONACO, path.slice("monaco/".length))
    : fileIn(join(HERE, "..", "rig"), path);
  if (!file) return undefined;
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  if (file.endsWith("editor.main.css")) {
    const css = readFileSync(file, "utf8").replace(/@font-face\{font-family:codicon;[^}]*\}/g, "");
    return { type, body: css };
  }
  return { type, body: readFileSync(file) };
}

/** Writes a save into the app's copy, and nowhere else. */
function write(app: string, file: string, text: string): void {
  const path = fileIn(app, file.split("/").map(encodeURIComponent).join("/"));
  if (!path) throw new Error(`a save of ${file} would leave the app's copy`);
  writeFileSync(path, text);
}

/** Routes the whole browser context to the worker. `app` is a copy: a save writes into it. */
export async function serve(
  context: BrowserContext,
  app: string,
  editorFile: string,
  gate: Gate,
  hooks: SiteHooks,
): Promise<Site> {
  const server = await startServer(app);
  /** Requests not finished, and when each was announced. */
  const open = new Map<PageRequest, number>();
  /** Calls `server.mjs` has been given and not answered. */
  const serving = new Set<{ url: string; since: number }>();
  /** The take is over: what still fails then is not the film's. */
  let closed = false;
  /** Logged requests that have not ended, by the hop now on the way. */
  const logged = new Map<PageRequest, string>();
  /**
   * The status of the redirect a request was answered with, or of the hop that led to it. Cancelled,
   * it ends as answered with that: one the page does not follow is reported as cancelled, and of a
   * chain the browser was given a hop, cookies and all.
   */
  const redirected = new WeakMap<PageRequest, number>();
  const held = new Map<PageRequest, Held>();
  const synchronous = new Set<string>();
  /** Given to the page already. */
  const released = new WeakSet<PageRequest>();
  /** Never to be given: its page has been replaced, or the browser has reported that it failed. */
  const dropped = new WeakSet<PageRequest>();
  const ended = (request: PageRequest, end: PageEnd) => {
    const id = logged.get(request);
    if (id === undefined) return;
    logged.delete(request);
    hooks.onEnd(id, end);
  };
  const cancelled = (request: PageRequest) => {
    const status = redirected.get(request);
    ended(request, status ? { outcome: "answered", status } : { outcome: "aborted" });
  };

  /** What the worker's own address says to one request. */
  const respond = async (request: Request): Promise<Answer> => {
    const url = new URL(request.url);
    if (url.pathname.startsWith(RIG)) {
      const path = url.pathname.slice(RIG.length);
      if (path === "save" && request.method === "POST") {
        const text = await request.text();
        write(app, editorFile, text);
        hooks.onSave(text);
        return { status: 204, headers: {}, body: "" };
      }
      const found = rigFile(path);
      if (!found) return { status: 404, headers: {}, body: "" };
      return { status: 200, headers: { "content-type": found.type }, body: found.body };
    }
    const file =
      request.method === "GET" && url.pathname !== "/server.mjs"
        ? fileIn(app, url.pathname)
        : undefined;
    if (file) {
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      const headers = { "content-type": type, "cache-control": "no-store" };
      return { status: 200, headers, body: readFileSync(file) };
    }
    if (!server) return { status: 404, headers: {}, body: "" };
    const call = { url: request.url, since: Date.now() };
    serving.add(call);
    try {
      const response = await server.fetch(request);
      return {
        status: response.status,
        headers: flatten(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      };
    } finally {
      serving.delete(call);
    }
  };

  /** A handler that throws is the film's bug: the page sees a 500 and the log says why. */
  const failed = (request: PageRequest, error: unknown): Answer => {
    if (!closed) process.stderr.write(`${request.url()}: ${String(error)}\n`);
    return { status: 500, headers: {}, body: "" };
  };

  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) {
      gate.note(request.url());
      return route.abort("blockedbyclient");
    }
    const frame = navigated(request);
    // The rig's screen stays: a page that asks for its window gets nothing, and the take fails.
    if (frame === "screen" && !url.pathname.startsWith(RIG)) {
      return route.fulfill({ status: 204 });
    }
    const body = request.postDataBuffer();
    const asked = new Request(url, {
      method: request.method(),
      headers: await request.allHeaders(),
      ...(body ? { body: new Uint8Array(body) } : {}),
    });
    const mark = unmark(asked.headers);
    const reply = await respond(asked).catch((error: unknown) => failed(request, error));
    // One the page has cancelled already is no longer logged, and is not held.
    const id = logged.get(request);
    if (id !== undefined && mark === "sync") synchronous.add(id);
    else if (id !== undefined) {
      await new Promise<void>((done) => {
        const release = () => {
          held.delete(request);
          released.add(request);
          done();
        };
        held.set(request, { id, request, mark, release });
      });
    }
    if (REDIRECTS.has(reply.status) && reply.headers.location) {
      redirected.set(request, reply.status);
    }
    if (frame === "film") {
      const { pathname, search } = url;
      await hooks.onDocument?.({ method: request.method(), url: pathname + search });
    }
    if (dropped.has(request)) return route.abort("aborted");
    return route.fulfill(reply);
  };

  // The gate's port is open to this machine while the take runs, so the rig, which holds the save,
  // is answered through the routes only.
  gate.answerWith(async (request) => {
    if (new URL(request.url).pathname.startsWith(RIG)) {
      return { status: 404, headers: {}, body: "" };
    }
    // A redirect's next hop comes this way, its mark still on.
    unmark(request.headers);
    return respond(request);
  });
  context.on("request", (request) => {
    open.set(request, Date.now());
    // A redirect's next hop never reaches the routes, but it is announced.
    const url = new URL(request.url());
    if (/^(https?|wss?):$/.test(url.protocol) && url.origin !== ORIGIN) gate.note(request.url());
    const from = request.redirectedFrom();
    if (from) {
      // The browser goes on to the next hop only once it has been given this one's answer.
      const status = from.existingResponse()?.status();
      if (status) redirected.set(request, status);
      const id = logged.get(from);
      logged.delete(from);
      if (id !== undefined) logged.set(request, id);
    } else if (
      url.origin === ORIGIN &&
      !url.pathname.startsWith(RIG) &&
      ["fetch", "xhr"].includes(request.resourceType())
    ) {
      // Logged as it is announced: one cancelled at once never reaches the routes.
      // The page's count of it, from the mark; none for a web worker's or a synchronous one.
      const sent = Number(request.headers().accept?.split(`${MARK}sent-`)[1]);
      const id = hooks.onCall({ method: request.method(), url: url.pathname + url.search }, sent);
      if (id !== undefined) logged.set(request, id);
    }
  });
  context.on("requestfinished", (request) => {
    open.delete(request);
    const response = request.existingResponse();
    if (!response) return;
    const status = response.status();
    // A redirect that is followed ends at its last hop, announced next. The browser follows none to
    // an address it cannot read: that answer is the end.
    const { location } = response.headers();
    if (REDIRECTS.has(status) && location && URL.canParse(location, request.url())) return;
    ended(request, { outcome: "answered", status });
  });
  context.on("requestfailed", (request) => {
    open.delete(request);
    // Cancelled: its answer is never given, though it may yet come. The browser still takes the
    // cookies of a `keepalive` request it has reported cancelled.
    held.delete(request);
    dropped.add(request);
    if (request.failure()?.errorText === "net::ERR_ABORTED") cancelled(request);
    else ended(request, { outcome: "failed" });
  });
  await context.route("**/*", (route) =>
    answer(route).catch(async (error: unknown) => {
      // A page that has gone takes its requests with it.
      if (dropped.has(route.request())) return;
      await route.fulfill(failed(route.request(), error)).catch(() => {});
    }),
  );
  await context.routeWebSocket(/.*/, (socket) => {
    gate.note(socket.url());
    socket.close();
  });
  return {
    held: () => [...held.values()],
    synchronous: (id) => synchronous.has(id),
    pending: () => open.size,
    stuck(ms) {
      const before = Date.now() - ms;
      const call = [...serving].find(({ since }) => since <= before);
      const own = [...open].find(
        ([request, since]) =>
          since <= before && !request.isNavigationRequest() && !held.has(request),
      );
      return { server: call?.url, request: own?.[0].url() };
    },
    blocked: gate.blocked,
    leaving() {
      // Those of the old page: the new one does not exist yet, so none is its own.
      const old = [...logged.keys()].filter((request) => !released.has(request));
      return () => {
        // One given its answer since is logged as answered, when the browser says it has it.
        for (const request of old.filter((request) => !released.has(request))) {
          cancelled(request);
          dropped.add(request);
          held.get(request)?.release();
        }
      };
    },
    close: async () => {
      closed = true;
      await server?.close();
    },
  };
}
