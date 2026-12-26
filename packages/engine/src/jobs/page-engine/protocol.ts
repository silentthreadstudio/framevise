/**
 * The little of Chrome's debugging protocol that drawing a page needs, over a web socket of our
 * own. Node's `WebSocket` always asks for packed messages and then breaks off at one of more than
 * 4 MB unpacked, which a picture easily is; ours asks for none, and Chrome packs none.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect as dial, type Socket } from "node:net";
import { join } from "node:path";

/** A message Chrome sends by itself. */
export interface Said {
  method: string;
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's own messages, read where they are used.
  params: any;
}

export interface Protocol {
  /**
   * Asks Chrome for one thing; rejects when it refuses. It stays open when the connection ends:
   * `lost` is told of that.
   */
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's own answers, read where they are used.
  send(method: string, params?: object, session?: string): Promise<any>;
}

/** How often a starting browser is looked at. */
const LOOK_MS = 5;

/** Where the browser of `profile` listens, once it says so there; undefined after `signal`. */
async function address(
  profile: string,
  signal: AbortSignal,
): Promise<{ port: number; path: string } | undefined> {
  while (!signal.aborted) {
    try {
      const said = readFileSync(join(profile, "DevToolsActivePort"), "utf8");
      const [, port, path] = /^(\d+)\n(\/\S+)/.exec(said) ?? [];
      if (path) return { port: Number(port), path };
    } catch {}
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
  return undefined;
}

/** Gives the next bytes of a socket, as many as asked for; rejects once it has ended. */
function bytesOf(socket: Socket): (count: number) => Promise<Buffer> {
  const parts: AsyncIterator<Buffer> = socket[Symbol.asyncIterator]();
  let rest: Buffer = Buffer.alloc(0);
  return async (count) => {
    const got = [rest];
    for (let have = rest.length; have < count; ) {
      const { value, done } = await parts.next();
      if (done) throw new Error("the connection ended");
      got.push(value);
      have += value.length;
    }
    const all = got.length > 1 ? Buffer.concat(got) : rest;
    rest = all.subarray(count);
    return all.subarray(0, count);
  };
}

/** The first byte of a whole message of text, the only kind either side sends. */
const TEXT = 0x81;

/** The next message; its length is in the second byte, or after it where that says 126 or 127. */
async function message(take: (count: number) => Promise<Buffer>): Promise<string> {
  const [kind, short = 0] = await take(2);
  if (kind !== TEXT) throw new Error("the browser ended the connection");
  let length = short;
  if (short === 126) length = (await take(2)).readUInt16BE();
  if (short === 127) length = Number((await take(8)).readBigUInt64BE());
  return (await take(length)).toString();
}

/** A message as a client has to send it: masked, here with zeros, which change nothing. */
function masked(text: string): Buffer {
  const said = Buffer.from(text);
  const { length } = said;
  const head = Buffer.alloc(length < 126 ? 6 : length < 65_536 ? 8 : 14);
  head[0] = TEXT;
  head[1] = 0x80 | (length < 126 ? length : length < 65_536 ? 126 : 127);
  if (head.length === 8) head.writeUInt16BE(length, 2);
  if (head.length === 14) head.writeBigUInt64BE(BigInt(length), 2);
  return Buffer.concat([head, said]);
}

/**
 * Connects to the browser that was started on `profile`; `heard` gets what it says by itself, in
 * order with its answers, and `lost` is called when the connection ends or never comes about.
 * `signal` ends the wait for the browser.
 */
export async function connect(
  profile: string,
  signal: AbortSignal,
  heard: (said: Said) => void,
  lost: () => void,
): Promise<Protocol> {
  const at = await address(profile, signal);
  if (!at) throw new Error("the browser was gone before it could be reached");
  const waiting = new Map<number, { yes: (value: unknown) => void; no: (e: Error) => void }>();
  const hear = (text: string) => {
    const { id, error, result, method, params } = JSON.parse(text);
    if (!id) return heard({ method, params });
    const asked = waiting.get(id);
    waiting.delete(id);
    if (error) asked?.no(new Error(error.message));
    else asked?.yes(result);
  };
  const socket = dial(at.port, "127.0.0.1");
  // Its reader is told too; without this, one said after that would end framevise.
  socket.on("error", () => {});
  socket.write(
    `GET ${at.path} HTTP/1.1\r\nHost: 127.0.0.1:${at.port}\r\n` +
      "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n" +
      `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`,
  );
  await new Promise<void>((open) => {
    const listen = async () => {
      const take = bytesOf(socket);
      let answer = "";
      while (!answer.endsWith("\r\n\r\n")) answer += await take(1);
      if (!answer.startsWith("HTTP/1.1 101 ")) throw new Error("the browser refused to talk");
      open();
      while (true) hear(await message(take));
    };
    listen().catch(() => {
      socket.destroy();
      lost();
    });
  });
  let last = 0;
  return {
    send(method, params = {}, sessionId) {
      return new Promise((yes, no) => {
        waiting.set(++last, { yes, no });
        socket.write(masked(JSON.stringify({ id: last, method, params, sessionId })));
      });
    },
  };
}
