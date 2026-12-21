/**
 * The film's `app/server.mjs`, run on a thread of its own: a handler that never returns holds that
 * thread only, so the step limit and a stop still work, and the thread is ended with the take.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

export interface Call {
  id: number;
  url: string;
  method: string;
  headers: [string, string][];
  body: Uint8Array | null;
}

export type Reply =
  | { id: number; status: number; headers: Record<string, string>; body: Uint8Array }
  | { id: number; error: string };

export interface AppServer {
  fetch(request: Request): Promise<Response>;
  close(): Promise<void>;
}

export async function startServer(app: string): Promise<AppServer | undefined> {
  const file = join(app, "server.mjs");
  if (!existsSync(file)) return undefined;
  const thread = new Worker(new URL("./server-thread.ts", import.meta.url), {
    workerData: pathToFileURL(file).href,
    // Stdout carries the worker's progress lines: what the film's server prints goes to stderr.
    stdout: true,
  });
  thread.stdout.pipe(process.stderr, { end: false });
  const waiting = new Map<number, (reply: Reply) => void>();
  let dead: string | undefined;
  const ready = new Promise<void>((done, fail) => {
    const end = (why: string) => {
      dead ??= why;
      fail(new Error(dead));
      for (const [id, settle] of waiting) settle({ id, error: dead });
      waiting.clear();
    };
    thread.on("message", (message: Reply | { ready: true }) => {
      if ("ready" in message) return done();
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    });
    thread.on("error", (error) => end(`app/server.mjs: ${error.message}`));
    thread.on("exit", () => end("app/server.mjs ended its thread"));
  });
  const close = async () => {
    await thread.terminate();
  };
  await ready;

  let calls = 0;
  return {
    close,
    async fetch(request) {
      if (dead) throw new Error(dead);
      const id = ++calls;
      const body = request.body ? new Uint8Array(await request.arrayBuffer()) : null;
      const reply = await new Promise<Reply>((settle) => {
        waiting.set(id, settle);
        const headers = [...request.headers] as [string, string][];
        thread.postMessage({ id, url: request.url, method: request.method, headers, body });
      });
      if ("error" in reply) throw new Error(reply.error);
      const empty = [101, 204, 205, 304].includes(reply.status);
      return new Response(empty ? null : new Uint8Array(reply.body), {
        status: reply.status,
        headers: reply.headers,
      });
    },
  };
}
