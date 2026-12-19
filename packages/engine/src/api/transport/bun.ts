/** The transport port on `Bun.serve`: what the Bun-compiled engine runs. */
import { IDLE_TIMEOUT_S, type Listen } from "./port.ts";

/** A failure answers without detail: Bun's own error page could echo the request's URL. */
const error = () => new Response("the engine failed this request", { status: 500 });

export const listen: Listen = async (options, handler) => {
  const fetch = (request: Request) => handler(request);
  const server =
    "unix" in options
      ? Bun.serve({
          unix: options.unix,
          idleTimeout: IDLE_TIMEOUT_S,
          maxRequestBodySize: options.maxBody,
          development: false,
          fetch,
          error,
        })
      : Bun.serve({
          hostname: options.hostname,
          port: options.port,
          idleTimeout: IDLE_TIMEOUT_S,
          maxRequestBodySize: options.maxBody,
          development: false,
          fetch,
          error,
        });
  return {
    port: "unix" in options ? undefined : server.port,
    stop: () => server.stop(true),
  };
};
