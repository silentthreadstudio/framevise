/**
 * The room's own scheme. The page loads from `framevise-room://app`, so the engine sees a real origin
 * (`ROOM_ORIGIN`) on its requests, and only the built renderer is served: nothing outside `root`.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import type { Protocol } from "electron";

export const ROOM_SCHEME = "framevise-room";
export const ROOM_PAGE = `${ROOM_SCHEME}://app/index.html`;

/** Must run before the app is ready. */
export function registerRoomScheme(protocol: Pick<Protocol, "registerSchemesAsPrivileged">): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ROOM_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** The file under `root` that `url` names, or undefined when it names none or one outside it. */
export function roomFile(root: string, url: string): string | undefined {
  try {
    const { protocol, host, pathname } = new URL(url);
    if (protocol !== `${ROOM_SCHEME}:` || host !== "app") return undefined;
    const path = decodeURIComponent(pathname);
    if (path.includes("\0") || path.includes("\\")) return undefined;
    const base = realpathSync(root);
    // Real paths, so neither an encoded `..` nor a link leads out.
    const file = realpathSync(join(base, path));
    const within = relative(base, file);
    if (within === "" || within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) {
      return undefined;
    }
    return statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Answers the room scheme from `root` (`dist/renderer`). */
export function roomProtocolHandler(root: string): (request: Request) => Response {
  return (request) => {
    const file = request.method === "GET" ? roomFile(root, request.url) : undefined;
    if (!file) return new Response("not found", { status: 404 });
    return new Response(new Uint8Array(readFileSync(file)), {
      headers: {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
      },
    });
  };
}
