/** The transport port on `Bun.serve`: what the Bun-compiled engine runs. */
import { IDLE_TIMEOUT_S, type Listen } from "./port.ts";

export const listen: Listen = async (options, handler) => {
  const fetch = (request: Request) => handler(request);
  const server =
    "unix" in options
      ? Bun.serve({ unix: options.unix, idleTimeout: IDLE_TIMEOUT_S, fetch })
      : Bun.serve({
          hostname: options.hostname,
          port: options.port,
          idleTimeout: IDLE_TIMEOUT_S,
          fetch,
        });
  return {
    port: "unix" in options ? undefined : server.port,
    stop: () => server.stop(true),
  };
};
