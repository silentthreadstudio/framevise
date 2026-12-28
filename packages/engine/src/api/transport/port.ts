/**
 * The transport port: how the engine listens for HTTP, on `Bun.serve` or on `node:http` (plan § 8
 * rule 9, AC11). Handlers speak the web's `Request` and `Response`, which both runtimes have. The
 * request's `signal` is aborted when the client leaves before its answer.
 */

export type Handler = (request: Request) => Promise<Response>;

/**
 * A Unix socket path, or a TCP host and port (0 picks a free one), and the largest request body
 * it takes in bytes: a larger one is answered 413 without being held in memory.
 */
export type ListenOptions = ({ unix: string } | { hostname: string; port: number }) & {
  maxBody: number;
};

export interface Listener {
  /** The TCP port it listens on; undefined on a Unix socket. */
  readonly port: number | undefined;
  /** Stops listening and closes every connection, waits included. */
  stop(): Promise<void>;
}

export type Listen = (options: ListenOptions, handler: Handler) => Promise<Listener>;

/** Longer than the longest gate wait (45 s), so a held request is never cut as idle. */
export const IDLE_TIMEOUT_S = 60;
