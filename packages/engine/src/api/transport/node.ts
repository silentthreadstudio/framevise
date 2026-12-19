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
 * Turns Node's request into a web `Request`, and the handler's `Response` back. The body is read
 * only when the handler reads it, and never past `maxBody`: a request declaring more is answered
 * 413 at once, and one that streams more fails its read and is answered 413. A response sent
 * before the body was read closes the connection, so the rest is never taken in.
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
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  };
  const tooLarge = () => new Response(`the body is larger than ${maxBody} bytes`, { status: 413 });
  try {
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
    const init = { method, headers, ...(unread ? { body, duplex: "half" } : {}) };
    const url = `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`;
    let response: Response;
    try {
      response = await handler(new Request(url, init as RequestInit));
    } catch (e) {
      if (read <= maxBody) throw e;
      response = tooLarge();
    }
    // A handler that caught the failed read itself still answers 413.
    await send(read > maxBody ? tooLarge() : response);
  } catch (e) {
    if (res.headersSent) {
      res.end();
      return;
    }
    await send(new Response(e instanceof Error ? e.message : String(e), { status: 500 }));
  }
}
