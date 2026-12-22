/**
 * The one address the recorded browser can reach. Every request is answered here, from the rig,
 * from Monaco's installed files, from the film's `app/` copy or from its `server.mjs`. A request
 * to anywhere else is aborted and remembered by address.
 */
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { BrowserContext, Request as PageRequest, Route } from "playwright-core";
import { within } from "./folders.ts";
import { type Answer, type Gate, ORIGIN } from "./gate.ts";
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
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};

export interface PageCall {
  method: string;
  /** Path and query: the origin is always the worker's. */
  url: string;
}

export interface SiteHooks {
  /** A fetch or XHR of the film's page; the returned object takes its `status` once known. */
  onCall(call: PageCall): Record<string, unknown> | undefined;
  onSave(text: string): void;
}

export interface Site {
  /** Ends the thread `app/server.mjs` runs on. */
  close(): Promise<void>;
  /** Requests the page has sent and not finished reading. */
  pending(): number;
  /** The address of one of them. */
  waiting(): string | undefined;
  /** The first address outside the worker's own that was asked for, if any. */
  blocked(): string | undefined;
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
  const open = new Set<PageRequest>();

  /** What the worker's own address says to one request. */
  const respond = async (request: Request, logged?: Record<string, unknown>): Promise<Answer> => {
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
    const reply = (status: number, headers: Record<string, string>, body: Buffer | string) => {
      if (logged) logged.status = status;
      return { status, headers, body };
    };
    const file =
      request.method === "GET" && url.pathname !== "/server.mjs"
        ? fileIn(app, url.pathname)
        : undefined;
    if (file) {
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      return reply(200, { "content-type": type, "cache-control": "no-store" }, readFileSync(file));
    }
    if (!server) return reply(404, {}, "");
    const response = await server.fetch(request);
    return reply(
      response.status,
      Object.fromEntries(response.headers),
      Buffer.from(await response.arrayBuffer()),
    );
  };

  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) {
      gate.note(request.url());
      return route.abort("blockedbyclient");
    }
    const logged =
      !url.pathname.startsWith(RIG) && ["fetch", "xhr"].includes(request.resourceType())
        ? hooks.onCall({ method: request.method(), url: url.pathname + url.search })
        : undefined;
    const body = request.postDataBuffer();
    return route.fulfill(
      await respond(
        new Request(url, {
          method: request.method(),
          headers: await request.allHeaders(),
          ...(body ? { body: new Uint8Array(body) } : {}),
        }),
        logged,
      ),
    );
  };

  // The gate's port is open to this machine while the take runs, so the rig, which holds the save,
  // is answered through the routes only.
  gate.answerWith(async (request) =>
    new URL(request.url).pathname.startsWith(RIG)
      ? { status: 404, headers: {}, body: "" }
      : respond(request),
  );
  context.on("request", (request) => {
    open.add(request);
    // A redirect's next hop never reaches the routes, but it is announced.
    const url = new URL(request.url());
    if (/^(https?|wss?):$/.test(url.protocol) && url.origin !== ORIGIN) gate.note(request.url());
  });
  context.on("requestfinished", (request) => open.delete(request));
  context.on("requestfailed", (request) => open.delete(request));
  await context.route("**/*", (route) =>
    answer(route).catch(async (error: unknown) => {
      // A handler that throws is the film's bug: the page sees a 500 and the log says why.
      process.stderr.write(`${route.request().url()}: ${String(error)}\n`);
      await route.fulfill({ status: 500 }).catch(() => {});
    }),
  );
  await context.routeWebSocket(/.*/, (socket) => {
    gate.note(socket.url());
    socket.close();
  });
  return {
    pending: () => open.size,
    waiting: () => [...open][0]?.url(),
    blocked: gate.blocked,
    close: async () => server?.close(),
  };
}
