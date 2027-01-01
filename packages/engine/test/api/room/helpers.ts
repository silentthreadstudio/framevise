/**
 * Shared pieces for the room suites: an engine served in this process on each transport this
 * runtime loads (Bun loads both, Node only its own), and a client that sends exactly the headers
 * it is given.
 */
import { fstatSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { type IncomingHttpHeaders, request } from "node:http";
import { type Socket, connect as tcp } from "node:net";
import { join } from "node:path";
import { ROOM_ORIGIN } from "@framevise/spec";
import { serve } from "../../../src/api/index.ts";
import type { Listen } from "../../../src/api/transport/index.ts";
import { connect, type EngineClient, enginePaths } from "../../../src/client/index.ts";
import { onEnd } from "../../helpers/limits.ts";
import { withHome } from "../helpers.ts";

export { until } from "../../helpers/spawning.ts";

export const LISTENS: { name: string; listen: Listen }[] = [
  ...(process.versions.bun
    ? [{ name: "bun", listen: (await import("../../../src/api/transport/bun.ts")).listen }]
    : []),
  { name: "node", listen: (await import("../../../src/api/transport/node.ts")).listen },
];

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
  text: string;
  json: <T = Record<string, unknown>>() => T;
}

export interface Ask {
  method?: string;
  /** Sent as written, so dot segments and encodings reach the server. */
  path: string;
  /** `null` leaves the token out; absent sends the session's. */
  token?: string | null;
  /** `null` sends none; absent sends the room's. */
  origin?: string | null;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface Room {
  port: number;
  token: string;
  /** The toy film's folder. */
  film: string;
  root: string;
  home: string;
  client: EngineClient;
  logs: string[];
  stop(): Promise<void>;
  ask(ask: Ask): Promise<Reply>;
  /** The request's path with its token. */
  url(path: string, token?: string | null): string;
}

/**
 * The room cuts an answer whose folders take over half a second. Until the returned function is
 * called that clock stands still, so a busy machine cuts none.
 */
export function unhurried(): () => void {
  const real = performance.now;
  performance.now = () =>
    new Error().stack?.includes("submission.ts") ? 0 : real.call(performance);
  return () => {
    performance.now = real;
  };
}

export function withRoom(listen: Listen, fn: (room: Room) => Promise<void>): Promise<void> {
  return withHome(async ({ home, film, root }) => {
    const hurried = unhurried();
    const logs: string[] = [];
    const engine = await serve({ home, listen, log: (m) => logs.push(m) });
    // In this process: a test that hangs would keep its server, and Node its file, for ever.
    onEnd(() => engine.stop());
    try {
      const token = readFileSync(enginePaths(home).token, "utf8");
      const port = engine.pagePort;
      const url = (path: string, given: string | null = token) =>
        given === null ? path : `${path}${path.includes("?") ? "&" : "?"}token=${given}`;
      const ask = (a: Ask) => send(port, { ...a, path: url(a.path, a.token) });
      const client = await connect({ home, autostart: false });
      const stop = () => engine.stop();
      await fn({ port, token, film, root, home, client, logs, stop, ask, url });
    } finally {
      hurried();
      await engine.stop();
      rmSync(enginePaths(home).lock, { force: true });
    }
  });
}

function send(port: number, { method, path, origin, headers, body }: Ask): Promise<Reply> {
  const sent = { ...headers };
  if (origin !== null) sent.origin = origin ?? ROOM_ORIGIN;
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method: method ?? "GET", path, headers: sent, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const data = Buffer.concat(chunks);
          const text = data.toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: data,
            text,
            json: <T>() => JSON.parse(text) as T,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(typeof body === "string" || body === undefined ? body : JSON.stringify(body));
  });
}

/** Replaces the toy film's `film.json` with one of the spec's valid films, keeping its id. */
export function useFilm(dir: string, fixture: "windowed-film" | "beat-film"): void {
  const from = join(
    import.meta.dirname,
    "../../../../spec/test/fixtures/valid",
    fixture,
    "film.json",
  );
  const film = JSON.parse(readFileSync(from, "utf8"));
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...film, id: "toy" }));
}

/** A GET over a bare socket, so the test decides when to read and when to leave. */
export function open(port: number, path: string): Promise<{ socket: Socket; head: string }> {
  return new Promise((resolve, reject) => {
    const socket = tcp(port, "127.0.0.1", () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
    });
    socket.once("error", reject);
    socket.once("data", (chunk: Buffer) => {
      socket.pause();
      resolve({ socket, head: chunk.toString("latin1") });
    });
  });
}

/** How many descriptors of this process hold the file at `path`. */
export function openOn(path: string): number {
  const { ino, dev } = statSync(path);
  let count = 0;
  for (let fd = 0; fd < 2048; fd++) {
    try {
      const stat = fstatSync(fd);
      if (stat.ino === ino && stat.dev === dev) count++;
    } catch {}
  }
  return count;
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
