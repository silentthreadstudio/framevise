/**
 * One JSON request to the engine over its Unix socket, on `node:http`, which Bun and Node both
 * run (Node's `fetch` cannot reach a Unix socket).
 */
import { request } from "node:http";
import { resolve } from "node:path";

export interface Reply {
  status: number;
  body: unknown;
}

/** No engine answers on the socket: none started yet, or it went away. The CLI's exit 5. */
export class EngineUnavailableError extends Error {
  override name = "EngineUnavailableError";
}

/** One took the request and gave no answer in the time it had: it is there, and may be busy. */
export class EngineSilentError extends Error {
  override name = "EngineSilentError";
}

/** The longest socket path the system connects to, in bytes, its closing NUL left out. */
export const SOCKET_PATH_MAX = process.platform === "linux" ? 107 : 103;

/** The socket's path is longer than that: no engine can be reached on this home. */
export class SocketPathError extends Error {
  override name = "SocketPathError";
}

/**
 * What to tell the person when `socket`, resolved, is too long a path; nothing when it is not. A
 * relative one is measured resolved, as the engine a client starts gets it.
 */
export function socketPathFault(socket: string): string | undefined {
  const path = resolve(socket);
  const over = Buffer.byteLength(path) - SOCKET_PATH_MAX;
  if (over <= 0) return undefined;
  return (
    `the engine socket path ${path} is too long for this system, by ${over} ` +
    `byte${over === 1 ? "" : "s"}: set FRAMEVISE_HOME to a shorter folder`
  );
}

/** The socket errors that mean nothing is listening there. */
const ABSENT = new Set(["ENOENT", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ENOTSOCK"]);

/** The events of a request and its answer; with two @types/node versions installed, they lose them. */
interface FailureEvents {
  once(event: "error", listener: (error: Error & { code?: string }) => void): void;
}

/** `limitMs`: how long the engine has to answer; without it, as long as it takes. */
export function send(
  socket: string,
  method: string,
  path: string,
  body?: unknown,
  limitMs?: number,
): Promise<Reply> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reply = new Promise<Reply>((resolve, reject) => {
    // Not an absent engine: starting one would not help.
    const fault = socketPathFault(socket);
    if (fault) return reject(new SocketPathError(fault));
    const failed = (e: Error & { code?: string }) =>
      reject(
        e.code && ABSENT.has(e.code)
          ? new EngineUnavailableError(`no engine answers on ${socket} (${e.code})`)
          : e,
      );
    const req = request(
      {
        socketPath: socket,
        method,
        path,
        headers: payload === undefined ? {} : { "content-type": "application/json" },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        // An engine that ends in the middle of its answer.
        (res as unknown as FailureEvents).once("error", failed);
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          try {
            resolve({
              status: res.statusCode ?? 0,
              body: text === "" ? undefined : JSON.parse(text),
            });
          } catch {
            reject(new Error(`the engine answered ${method} ${path} with text that is not JSON`));
          }
        });
      },
    );
    (req as unknown as FailureEvents).once("error", failed);
    if (limitMs !== undefined) {
      timer = setTimeout(() => {
        reject(new EngineSilentError(`the engine on ${socket} does not answer`));
        req.destroy();
      }, limitMs);
    }
    req.end(payload);
  });
  return reply.finally(() => clearTimeout(timer));
}
