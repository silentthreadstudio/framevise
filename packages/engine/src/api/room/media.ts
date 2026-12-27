/**
 * A film's files for the room (`/room/v0/media/<film>/<path>`), with byte ranges. A file is served
 * only when its real path lies inside the film folder, it is a regular file with no other hard
 * link, and it is read from the descriptor that was checked, a chunk at a time.
 */
import { closeSync, read, realpathSync } from "node:fs";
import { extname, join } from "node:path";
import { FilePath } from "@framevise/spec";
import { openSource } from "../../film/confine.ts";

const CHUNK = 64 * 1024;

/**
 * The types served. Anything else, a film's HTML and scripts included, is served as bytes, so no
 * file of a film ever runs on the engine's origin.
 */
const TYPES: Record<string, string> = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** The file at `path` (as in the URL, still encoded) of the film at `dir`, or undefined. */
export function serveMedia(dir: string, path: string, request: Request): Response | undefined {
  const root = filmRoot(dir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return undefined;
  }
  const file = root && openFilmFile(root, decoded);
  if (!file) return undefined;
  const { fd, size, name } = file;
  const headers: Record<string, string> = {
    "content-type": TYPES[extname(name).toLowerCase()] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    // An SVG opened as a page runs nothing.
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  };
  const range = parseRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    closeSync(fd);
    headers["content-range"] = `bytes */${size}`;
    return new Response(null, { status: 416, headers });
  }
  const { from, to } = range ?? { from: 0, to: size };
  if (range) headers["content-range"] = `bytes ${from}-${to - 1}/${size}`;
  headers["content-length"] = String(to - from);
  return new Response(bytes(fd, from, to, request.signal), {
    status: range ? 206 : 200,
    headers,
  });
}

/**
 * The film folder to read from, or undefined when it is no longer the folder that loaded: `dir` was
 * its real path then, so a link now standing there, or above it, leads somewhere else.
 */
export function filmRoot(dir: string): string | undefined {
  try {
    return realpathSync(dir) === dir ? realpathSync.native(dir) : undefined;
  } catch {
    return undefined;
  }
}

/** Opens the file at `path` of the film at `root`, when it may be served; the caller closes it. */
export function openFilmFile(root: string, path: string) {
  // No `..`, absolute path, backslash or control character, however the URL spelled it.
  if (!FilePath.safeParse(path).success) return undefined;
  try {
    // Links are followed first, then what they lead to must lie inside the film.
    const source = openSource(root, realpathSync.native(join(root, path)));
    if ("why" in source) return undefined;
    return { fd: source.fd, size: source.stat.size, name: source.real };
  } catch {
    return undefined;
  }
}

/**
 * The bytes a `Range` header asks for, `to` excluded; undefined for none, or one the engine does
 * not serve (several ranges, another unit, bad syntax), which gets the whole file.
 */
export function parseRange(
  header: string | null,
  size: number,
): { from: number; to: number } | "unsatisfiable" | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  const [, first = "", last = ""] = match ?? [];
  if (first === "" && last === "") return undefined;
  if (first === "") {
    const length = Math.min(Number(last), size);
    return length === 0 ? "unsatisfiable" : { from: size - length, to: size };
  }
  const from = Number(first);
  if (last !== "" && Number(last) < from) return undefined;
  if (from >= size) return "unsatisfiable";
  return { from, to: last === "" ? size : Math.min(Number(last) + 1, size) };
}

/**
 * Streams `[from, to)` of `fd`, reading only as the client takes it, and closes `fd` once: at the
 * end, on an error, or when the client leaves.
 */
function bytes(fd: number, from: number, to: number, signal: AbortSignal) {
  let position = from;
  let open = true;
  let reading = false;
  let left = false;
  // A read in flight holds the descriptor: closing under it could hand its number to another file.
  const close = () => {
    left = true;
    if (!open || reading) return;
    open = false;
    closeSync(fd);
    signal.removeEventListener("abort", close);
  };
  signal.addEventListener("abort", close);
  // A client that left before the body was made fires no event.
  if (signal.aborted) close();
  return new ReadableStream<Uint8Array>(
    {
      pull: (controller) =>
        new Promise<void>((done) => {
          const fail = (error: Error) => {
            close();
            controller.error(error);
            done();
          };
          // Nothing is left to send to: end quietly, since an errored body is printed.
          const quit = () => {
            try {
              controller.close();
            } catch {}
            done();
          };
          if (left) return quit();
          if (position >= to) {
            close();
            controller.close();
            return done();
          }
          const chunk = new Uint8Array(Math.min(CHUNK, to - position));
          reading = true;
          read(fd, chunk, 0, chunk.length, position, (error, count) => {
            reading = false;
            if (left) {
              close();
              return quit();
            }
            if (error) return fail(error);
            if (count === 0) return fail(new Error("the file got shorter while it was served"));
            position += count;
            controller.enqueue(chunk.subarray(0, count));
            if (position >= to) {
              close();
              controller.close();
            }
            done();
          });
        }),
      cancel: close,
    },
    { highWaterMark: 0 },
  );
}
