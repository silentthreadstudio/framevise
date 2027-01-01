/**
 * The sign that a request (a `gate wait`, unless another is named) is held, for the tests that act
 * on a held one: a fixed sleep lets a slow start reach the engine after the test has moved on.
 */
import { renameSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { clientOn, enginePaths } from "@framevise/engine/client";

/** The relayed request's events; with two @types/node versions installed, ClientRequest loses them. */
interface UpstreamEvents {
  once(event: "error" | "finish", listener: () => void): void;
}

/**
 * Takes the socket of the engine running in `engineHome` and passes every request on to it, so the
 * test sees the one for `route` arrive. `held(wait)` resolves once the engine has that request and has
 * answered one sent after it, and rejects if `wait`, the command making it, ends first. `remove`
 * stops listening and puts the engine's own socket back where it was; a request it is already
 * passing on is left to finish.
 */
export async function relay(engineHome: string, route = "/v0/gate/wait") {
  const paths = enginePaths(engineHome);
  const real = join(engineHome, "real.sock");
  renameSync(paths.socket, real);
  let arrived = () => {};
  const reached = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const server = createServer((req, res) => {
    const { method, url: path, headers } = req;
    const upstream = request({ socketPath: real, method, path, headers }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    const events = upstream as unknown as UpstreamEvents;
    // The engine died: the caller's connection is cut, as on the engine's own socket.
    events.once("error", () => res.destroy());
    if (path === route) {
      events.once("finish", () =>
        clientOn({ ...paths, socket: real })
          .info()
          .then(arrived),
      );
    }
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    server.close();
    renameSync(real, paths.socket);
  };
  const held = (wait: Promise<unknown>) =>
    Promise.race([
      reached,
      wait.then((run) => {
        throw new Error(`the wait ended before the engine held it: ${JSON.stringify(run)}`);
      }),
    ]);
  return { held, remove };
}
