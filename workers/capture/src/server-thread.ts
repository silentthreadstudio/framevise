/** The thread `app/server.mjs` runs on: it answers one call for each message. */
import { parentPort, workerData } from "node:worker_threads";
import type { Call, Reply } from "./server.ts";

const port = parentPort;
if (!port) throw new Error("this file is run as a thread");

const loaded = (await import(workerData as string)) as { fetch?: unknown };
if (typeof loaded.fetch !== "function") throw new Error("it must export a fetch(Request) function");
const handler = loaded.fetch as (request: Request) => Response | Promise<Response>;

port.on("message", async ({ id, url, method, headers, body }: Call) => {
  let reply: Reply;
  try {
    const request = new Request(url, {
      method,
      headers,
      ...(body ? { body: new Uint8Array(body) } : {}),
    });
    const response = await handler(request);
    reply = {
      id,
      status: response.status,
      // As pairs, so that two cookies stay two.
      headers: [...response.headers],
      body: new Uint8Array(await response.arrayBuffer()),
    };
  } catch (error) {
    reply = { id, error: String(error) };
  }
  port.postMessage(reply);
});
port.postMessage({ ready: true });
