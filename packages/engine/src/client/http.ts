/**
 * One JSON request to the engine over its Unix socket, on `node:http`, which Bun and Node both
 * run (Node's `fetch` cannot reach a Unix socket).
 */
import { request } from "node:http";

export interface Reply {
  status: number;
  body: unknown;
}

/** No engine answers on the socket: none started yet, or it went away. The CLI's exit 5. */
export class EngineUnavailableError extends Error {
  override name = "EngineUnavailableError";
}

/** The longest path of a Unix socket the system connects to, in bytes. */
export const SOCKET_PATH_MAX = process.platform === "linux" ? 107 : 104;

/** What to tell the person when `socket` is a longer path than that; nothing when it is not. */
export function socketPathFault(socket: string): string | undefined {
  const over = Buffer.byteLength(socket) - SOCKET_PATH_MAX;
  if (over <= 0) return undefined;
  return (
    `the path of the engine's socket is too long for this system, by ${over} ` +
    `byte${over === 1 ? "" : "s"}: choose a shorter engine home (FRAMEVISE_HOME)`
  );
}

/** The socket errors that mean nothing is listening there. */
const ABSENT = new Set(["ENOENT", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ENOTSOCK"]);

/** The client request's events; with two @types/node versions installed, ClientRequest loses them. */
interface RequestEvents {
  once(event: "error", listener: (error: Error & { code?: string }) => void): void;
}

export function send(socket: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    // Not an absent engine: starting one would not help.
    const fault = socketPathFault(socket);
    if (fault) return reject(new Error(fault));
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
    (req as unknown as RequestEvents).once("error", (e) => {
      reject(
        e.code && ABSENT.has(e.code)
          ? new EngineUnavailableError(`no engine answers on ${socket} (${e.code})`)
          : e,
      );
    });
    req.end(payload);
  });
}
