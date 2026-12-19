/** The transport port on `node:http`: the Node twin (AC11), which Bun can load as well. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { IDLE_TIMEOUT_S, type Listen } from "./port.ts";

/** The server's events; with two @types/node versions installed, Server loses them. */
interface ServerEvents {
  once(event: "error", listener: (error: Error) => void): void;
}

export const listen: Listen = (options, handler) =>
  new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      void respond(req, res, handler);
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

/** Turns Node's request into a web `Request`, and the handler's `Response` back. */
async function respond(
  req: IncomingMessage,
  res: ServerResponse,
  handler: (request: Request) => Promise<Response>,
): Promise<void> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const method = req.method ?? "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, {
      method,
      headers,
      ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await handler(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
    res.end(e instanceof Error ? e.message : String(e));
  }
}
