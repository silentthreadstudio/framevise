/**
 * The browser's proxy: its only road to anything the routes do not answer. Redirect hops, and
 * sockets and requests of web workers, pass the routes by and arrive here, so whatever is asked for
 * outside the worker's own address is named and refused. Its own address is answered as usual,
 * but only to the take's browser: the request must be in the form a proxy is sent (a web page that
 * found the port cannot write one) and carry the secret made for this take. Who answers, the
 * film's server among them, is not handed that secret: no `proxy-*` header goes any further.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { BrowserContext } from "playwright-core";

export const ORIGIN = "http://capture.localhost";

export interface Answer {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
}

export type Respond = (request: Request) => Promise<Answer>;

/** A path of the gate's own, asked for once so the browser learns to send the secret. */
const HELLO = "/_gate";

export interface Gate {
  /** What the browser is told its proxy is. */
  proxy: { server: string; username: string; password: string };
  /**
   * Call once for a new context, before its requests are routed. The browser then sends the secret
   * unasked, which a shared worker, unable to answer for itself, depends on.
   */
  greet(context: BrowserContext): Promise<void>;
  /** Remembers the first address outside the worker's own that was asked for. */
  note(address: string): void;
  blocked(): string | undefined;
  /** Who answers for the worker's own address. */
  answerWith(respond: Respond): void;
  close(): void;
}

async function asRequest(message: IncomingMessage, url: URL): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of message) chunks.push(chunk as Buffer);
  // Node gives each name once and in lower case, however it was sent.
  const headers = Object.entries(message.headers)
    .filter(([name]) => !name.startsWith("proxy-"))
    .map(([name, value]) => [name, String(value)] as [string, string]);
  return new Request(url, {
    method: message.method ?? "GET",
    headers,
    ...(chunks.length > 0 ? { body: new Uint8Array(Buffer.concat(chunks)) } : {}),
  });
}

export async function openGate(): Promise<Gate> {
  let blocked: string | undefined;
  let respond: Respond | undefined;
  const note = (address: string) => {
    blocked ??= address;
  };
  const username = "take";
  const password = randomBytes(24).toString("base64url");
  const credentials = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const server = createServer(async (message, reply) => {
    try {
      // A proxy is sent the whole address; a path alone is someone else calling on the port.
      if (!/^https?:\/\//i.test(message.url ?? "")) {
        reply.writeHead(403).end();
        return;
      }
      const url = new URL(message.url ?? "");
      // Noted before the secret is asked for, so no request of the browser's goes unnamed.
      if (url.origin !== ORIGIN) {
        note(url.href);
        reply.writeHead(403).end();
        return;
      }
      if (message.headers["proxy-authorization"] !== credentials) {
        reply.writeHead(407, { "proxy-authenticate": 'Basic realm="capture"' }).end();
        return;
      }
      if (url.pathname === HELLO) {
        reply.writeHead(200, { "content-type": "text/html" }).end();
        return;
      }
      if (!respond) {
        reply.writeHead(503).end();
        return;
      }
      const answer = await respond(await asRequest(message, url));
      // Cookies come one to a line, and are sent one to a header.
      const cookies = answer.headers["set-cookie"]?.split("\n");
      const headers = { ...answer.headers, ...(cookies ? { "set-cookie": cookies } : {}) };
      reply.writeHead(answer.status, headers).end(answer.body);
    } catch {
      reply.writeHead(500).end();
    }
  });
  // HTTPS and every socket ask for a tunnel first, naming only the host and port.
  server.on("connect", (message, socket) => {
    note(message.url ?? "an unknown address");
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as { port: number };
  return {
    proxy: { server: `http://127.0.0.1:${address.port}`, username, password },
    async greet(context) {
      const page = await context.newPage();
      await page.goto(`${ORIGIN}${HELLO}`);
      await page.close();
    },
    note,
    blocked: () => blocked,
    answerWith: (answer) => {
      respond = answer;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
