/**
 * The browser's proxy: its only road to anything the routes do not answer. Redirect hops, and
 * sockets and requests of web workers, pass the routes by and arrive here, so whatever is asked for
 * outside the worker's own address is named and refused. Its own address is answered as usual.
 */
import { createServer, type IncomingMessage } from "node:http";

export const ORIGIN = "http://capture.localhost";

export interface Answer {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
}

export type Respond = (request: Request) => Promise<Answer>;

export interface Gate {
  /** What the browser is told its proxy is. */
  url: string;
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
  const headers = Object.entries(message.headers).map(
    ([name, value]) => [name, String(value)] as [string, string],
  );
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
  const server = createServer(async (message, reply) => {
    try {
      const url = new URL(message.url ?? "", ORIGIN);
      if (url.origin !== ORIGIN || !respond) {
        note(url.href);
        reply.writeHead(403).end();
        return;
      }
      const answer = await respond(await asRequest(message, url));
      reply.writeHead(answer.status, answer.headers).end(answer.body);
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
    url: `http://127.0.0.1:${address.port}`,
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
