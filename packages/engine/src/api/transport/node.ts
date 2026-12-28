/** The transport port on `node:http`: the Node twin (AC11), which Bun can load as well. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type Handler, IDLE_TIMEOUT_S, type Listen } from "./port.ts";

/** The server's events; with two @types/node versions installed, Server loses them. */
interface ServerEvents {
  once(event: "error", listener: (error: Error) => void): void;
}

export const listen: Listen = (options, handler) =>
  new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      void respond(req, res, handler, options.maxBody);
    });
    server.keepAliveTimeout = IDLE_TIMEOUT_S * 1000;
    (server as unknown as ServerEvents).once("error", reject);
    const ready = () => {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address ? address.port : undefined,
        stop: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    };
    if ("unix" in options) server.listen(options.unix, ready);
    else server.listen(options.port, options.hostname, ready);
  });

class TooLarge extends Error {}

/**
 * Writes the response as its body arrives, holding no more than the socket takes: it waits for
 * each drain, and cancels the body when the client goes. A body that fails after the head was sent
 * cuts the connection, so the client never takes the part for the whole.
 */
async function write(
  res: ServerResponse,
  response: Response,
  headers: Record<string, string>,
  headOnly: boolean,
): Promise<void> {
  const reader = response.body?.getReader();
  const cancel = () => void reader?.cancel().catch(() => {});
  if (res.destroyed) return cancel();
  res.writeHead(response.status, headers);
  // A HEAD takes no body, and one that never ends would be read forever.
  if (!reader || headOnly) {
    cancel();
    res.end();
    return;
  }
  res.once("close", cancel);
  try {
    res.flushHeaders();
    for (;;) {
      const { done, value } = await reader.read();
      if (res.destroyed) return cancel();
      if (done) break;
      if (!res.write(value)) await drained(res);
    }
    res.end();
  } catch {
    cancel();
    res.destroy();
  } finally {
    res.off("close", cancel);
  }
}

/** Resolves once the socket takes more, or once it is gone. */
function drained(res: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off("drain", done);
      res.off("close", done);
      resolve();
    };
    if (res.destroyed) return resolve();
    res.on("drain", done);
    res.on("close", done);
  });
}

/**
 * Turns Node's request into a web `Request`, and the handler's `Response` back. The body is read
 * only when the handler reads it, and never past `maxBody`: a request declaring more is answered
 * 413 at once, and one that streams more fails its read and is answered 413. A response sent
 * before the body was read closes the connection, so the rest is never taken in. A repeated or
 * malformed Host is answered 400 before any of it, and a failure never echoes the request's URL
 * (it can hold the page's token).
 */
async function respond(
  req: IncomingMessage,
  res: ServerResponse,
  handler: Handler,
  maxBody: number,
): Promise<void> {
  const method = req.method ?? "GET";
  let unread = method !== "GET" && method !== "HEAD";
  const send = async (response: Response) => {
    const headers = Object.fromEntries(response.headers);
    if (unread) headers.connection = "close";
    await write(res, response, headers, method === "HEAD");
  };
  const tooLarge = () => new Response(`the body is larger than ${maxBody} bytes`, { status: 413 });
  try {
    const host = hostOf(req);
    let url: string;
    try {
      if (host === null) throw new Error("bad Host");
      url = new URL(`http://${host ?? "localhost"}${req.url ?? "/"}`).href;
    } catch {
      return await send(new Response("bad Host or target", { status: 400 }));
    }
    if (Number(req.headers["content-length"] ?? 0) > maxBody) return await send(tooLarge());
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const chunks = req[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    let read = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) {
          unread = false;
          controller.close();
          return;
        }
        read += next.value.length;
        if (read > maxBody) controller.error(new TooLarge());
        else controller.enqueue(new Uint8Array(next.value));
      },
    });
    const left = new AbortController();
    // Bun's own request says so too.
    res.once("close", () => !res.writableEnded && left.abort());
    const { signal } = left;
    const init = { method, headers, signal, ...(unread ? { body, duplex: "half" } : {}) };
    let response: Response;
    try {
      response = await handler(new Request(url, init as RequestInit));
    } catch (e) {
      if (read <= maxBody) throw e;
      response = tooLarge();
    }
    // A handler that caught the failed read itself still answers 413.
    await send(read > maxBody ? tooLarge() : response);
  } catch {
    if (res.headersSent) {
      res.end();
      return;
    }
    await send(new Response("the engine failed this request", { status: 500 }));
  }
}

/**
 * The request's one Host header: undefined when it sent none, null when it sent several or one
 * that is not exactly a URL host (`127.0.0.1:1.evil`, a path, a default port spelled out).
 */
function hostOf(req: IncomingMessage): string | undefined | null {
  const hosts: string[] = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i]?.toLowerCase() === "host") hosts.push(req.rawHeaders[i + 1] ?? "");
  }
  const [host] = hosts;
  if (host === undefined) return undefined;
  if (hosts.length > 1 || host === "") return null;
  try {
    return new URL(`http://${host}`).host === host.toLowerCase() ? host : null;
  } catch {
    return null;
  }
}
