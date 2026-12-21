/**
 * The one address the recorded browser can reach. Nothing listens on a port: every request is
 * answered here, from the rig, from Monaco's installed files, from the film's `app/` copy or from
 * its `server.mjs`. A request to anywhere else is aborted and remembered by address.
 */
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext, Request as PageRequest, Route } from "playwright-core";

export const ORIGIN = "http://capture.localhost";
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
  /** Requests the page has sent and not finished reading. */
  pending(): number;
  /** The first address outside the worker's own that was asked for, if any. */
  blocked(): string | undefined;
}

type Handler = (request: Request) => Response | Promise<Response>;

/** The file `path` names inside `root`, or undefined when there is none or it leads outside. */
export function fileIn(root: string, path: string): string | undefined {
  let name = join(root, decodeURIComponent(path));
  if (existsSync(name) && statSync(name).isDirectory()) name = join(name, "index.html");
  if (!existsSync(name) || !statSync(name).isFile()) return undefined;
  return realpathSync(name).startsWith(`${realpathSync(root)}${sep}`) ? name : undefined;
}

async function serverHandler(app: string): Promise<Handler | undefined> {
  const file = join(app, "server.mjs");
  if (!existsSync(file)) return undefined;
  const loaded = (await import(pathToFileURL(file).href)) as { fetch?: unknown };
  if (typeof loaded.fetch !== "function") {
    throw new Error("app/server.mjs must export a fetch(Request) function");
  }
  return loaded.fetch as Handler;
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

/** Routes the whole browser context to the worker. `app` is a copy: a save writes into it. */
export async function serve(
  context: BrowserContext,
  app: string,
  editorFile: string,
  hooks: SiteHooks,
): Promise<Site> {
  const handler = await serverHandler(app);
  const open = new Set<PageRequest>();
  let blocked: string | undefined;

  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) {
      blocked ??= request.url();
      return route.abort("blockedbyclient");
    }
    if (url.pathname.startsWith(RIG)) {
      const path = url.pathname.slice(RIG.length);
      if (path === "save" && request.method() === "POST") {
        const text = request.postData() ?? "";
        writeFileSync(join(app, editorFile), text);
        hooks.onSave(text);
        return route.fulfill({ status: 204 });
      }
      const found = rigFile(path);
      if (!found) return route.fulfill({ status: 404 });
      return route.fulfill({ contentType: found.type, body: found.body });
    }

    const logged = ["fetch", "xhr"].includes(request.resourceType())
      ? hooks.onCall({ method: request.method(), url: url.pathname + url.search })
      : undefined;
    const reply = async (
      status: number,
      headers: Record<string, string>,
      body: Buffer | string,
    ) => {
      if (logged) logged.status = status;
      await route.fulfill({ status, headers, body });
    };
    const file =
      request.method() === "GET" && url.pathname !== "/server.mjs"
        ? fileIn(app, url.pathname)
        : undefined;
    if (file) {
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      return reply(200, { "content-type": type, "cache-control": "no-store" }, readFileSync(file));
    }
    if (!handler) return reply(404, {}, "");
    const body = request.postDataBuffer();
    const response = await handler(
      new Request(url, {
        method: request.method(),
        headers: await request.allHeaders(),
        ...(body ? { body: new Uint8Array(body) } : {}),
      }),
    );
    return reply(
      response.status,
      Object.fromEntries(response.headers),
      Buffer.from(await response.arrayBuffer()),
    );
  };

  context.on("request", (request) => open.add(request));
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
    blocked ??= socket.url();
    socket.close();
  });
  return { pending: () => open.size, blocked: () => blocked };
}
