/**
 * The little of Chrome's debugging protocol that drawing a page needs, over the `WebSocket` that
 * Bun and Node both have.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A message Chrome sends by itself. */
export interface Said {
  method: string;
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's own messages, read where they are used.
  params: any;
}

export interface Protocol {
  /**
   * Asks Chrome for one thing; rejects when it refuses. It stays open when the browser goes away:
   * whoever started the browser is told of that.
   */
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's own answers, read where they are used.
  send(method: string, params?: object, session?: string): Promise<any>;
}

/** How often a starting browser is looked at. */
const LOOK_MS = 5;

/** Where the browser of `profile` listens, once it says so there; undefined after `signal`. */
async function address(profile: string, signal: AbortSignal): Promise<string | undefined> {
  while (!signal.aborted) {
    try {
      const said = readFileSync(join(profile, "DevToolsActivePort"), "utf8");
      const [, port, path] = /^(\d+)\n(\/\S+)/.exec(said) ?? [];
      if (path) return `ws://127.0.0.1:${port}${path}`;
    } catch {}
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
  return undefined;
}

/**
 * Connects to the browser that was started on `profile`; `heard` gets what it says by itself, in
 * order with its answers. `signal` ends the wait for it.
 */
export async function connect(
  profile: string,
  signal: AbortSignal,
  heard: (said: Said) => void,
): Promise<Protocol> {
  const at = await address(profile, signal);
  if (!at) throw new Error("the browser was gone before it could be reached");
  const socket = new WebSocket(at);
  const waiting = new Map<number, { yes: (value: unknown) => void; no: (e: Error) => void }>();
  await new Promise<void>((done) => {
    socket.onopen = () => done();
  });
  socket.onmessage = ({ data }) => {
    const { id, error, result, method, params } = JSON.parse(String(data));
    if (!id) return heard({ method, params });
    const asked = waiting.get(id);
    waiting.delete(id);
    if (error) asked?.no(new Error(error.message));
    else asked?.yes(result);
  };
  let last = 0;
  return {
    send(method, params = {}, sessionId) {
      return new Promise((yes, no) => {
        waiting.set(++last, { yes, no });
        socket.send(JSON.stringify({ id: last, method, params, sessionId }));
      });
    },
  };
}
