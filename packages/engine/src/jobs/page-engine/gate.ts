/**
 * The only way out of the browser a page is drawn in. It is the browser's proxy, so whatever the
 * page asks for comes here, this Mac's own addresses included: the files of the page's copy are
 * given, and framevise's own stage to one that films; all else is refused and told.
 */
import { closeSync, createReadStream, realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, join, relative } from "node:path";
import { openSource } from "../../film/confine.ts";

/** The name the copy is served under: a browser trusts it as it does https. */
const HOST = "film.localhost";
export const HOME = `http://${HOST}/`;
/** Where the stage of a whole film is served: a copy never holds a `.fv`, so no file is hidden. */
export const STAGE_PAGE = ".fv/stage.html";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** What the page asked for and did not get: a file the copy lacks, or an address outside it. */
export type Denied = { missing: string } | { outside: string };

export interface Gate {
  port: number;
  /** The files of the copy that were given, by their paths in it. */
  read: ReadonlySet<string>;
  close(): void;
}

/**
 * Opens the gate to the copy at `root`; `denied` is told of a thing before the page is. `stage` is
 * the HTML given at `STAGE_PAGE`. `fetch` puts a file into the copy right before it is looked for.
 */
export async function pageGate(
  root: string,
  denied: (what: Denied) => void,
  stage?: string,
  fetch: (name: string) => void = () => {},
): Promise<Gate> {
  // Its folder's real path: the copy itself may be made only once the browser's turn has come.
  const real = join(realpathSync.native(dirname(root)), basename(root));
  const read = new Set<string>();
  const server = createServer((request, response) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "");
    } catch {
      // Asked as a server and not as a proxy: not by the browser this gate is for.
      response.writeHead(403).end();
      return;
    }
    if (url.host !== HOST) {
      denied({ outside: url.host });
      response.writeHead(403).end();
      return;
    }
    if (stage !== undefined && url.pathname === `/${STAGE_PAGE}`) {
      response.writeHead(200, { "content-type": TYPES[".html"] }).end(stage);
      return;
    }
    const name = serve(real, url.pathname, request, response, denied, fetch);
    if (name !== undefined) read.add(name);
  });
  server.on("connect", (request, socket) => {
    denied({ outside: (request.url ?? "").replace(/:443$/, "") });
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    read,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** Answers with a file of the copy, and gives its path in it; nothing when it may not be read. */
function serve(
  root: string,
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  denied: (what: Denied) => void,
  fetch: (name: string) => void,
): string | undefined {
  let name = path.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {}
  if (!name.includes("\0")) fetch(name);
  // Judged on the descriptor it is then read from: a link in the copy opens nothing.
  const file = name.includes("\0") ? { why: "is no name" } : openSource(root, join(root, name));
  if ("why" in file) {
    // The browser asks for this one by itself.
    if (name !== "favicon.ico") denied({ missing: name });
    response.writeHead(404).end();
    return undefined;
  }
  const { size } = file.stat;
  const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "") ?? [];
  const from = Number(first ?? 0);
  const to = Math.min(last ? Number(last) : size - 1, size - 1);
  const headers: Record<string, string | number> = {
    "content-type": TYPES[extname(name).toLowerCase()] ?? "application/octet-stream",
    "accept-ranges": "bytes",
  };
  if (from > to) {
    closeSync(file.fd);
    if (first === undefined) response.writeHead(200, { ...headers, "content-length": 0 }).end();
    else response.writeHead(416, { "content-range": `bytes */${size}` }).end();
    return relative(root, file.real);
  }
  if (first !== undefined) headers["content-range"] = `bytes ${from}-${to}/${size}`;
  headers["content-length"] = to - from + 1;
  response.writeHead(first === undefined ? 200 : 206, headers);
  const bytes = createReadStream("", { fd: file.fd, start: from, end: to });
  // A browser that has enough of a clip hangs up: the file is then closed as well.
  response.on("close", () => bytes.destroy());
  bytes.on("error", () => response.destroy()).pipe(response);
  return relative(root, file.real);
}
