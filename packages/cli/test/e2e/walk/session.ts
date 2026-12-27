/**
 * One throwaway session of framevise: a temp folder holding the engine home, the films and
 * everything the renderer writes to the system's temp folder. The agent's side is the built CLI;
 * the owner's side is `gate decide` or the room's route. Nothing here writes a file of the engine.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { ROOM_ORIGIN } from "@framevise/spec";
import { framevise, type Run } from "../../core/helpers.ts";
import { MARK } from "./reaper.ts";

export type Json = Record<string, unknown>;

const FIXTURE = join(import.meta.dirname, "film");
/** The engine whose new films keep the order this walk goes through. */
const EARLIER = join(import.meta.dirname, "../../../../engine/test/helpers/earlier.ts");
/** A command answers within 45 s; this many answers of `pending` is longer than any step here. */
const PENDING_MAX = 12;

export interface Session {
  root: string;
  home: string;
  films: string;
  /** The most the folder held, in KiB, looked at every two seconds. */
  peakKb(): number;
  /** Starts the engine that makes films in the earlier order; the CLI finds it running. */
  engine(): Promise<void>;
  /** Closes the reaper's stdin and waits until it has removed everything. */
  close(): Promise<void>;
}

export function openSession(): Session {
  const root = mkdtempSync(join(tmpdir(), "fv-film-walk-"));
  const home = join(root, "fv");
  const films = join(root, "films");
  const reaper: ChildProcess = spawn(
    process.execPath,
    [join(import.meta.dirname, "reaper.ts"), root],
    { detached: true, stdio: ["pipe", "ignore", "inherit"] },
  );
  const reaped = new Promise<void>((resolve) => {
    (reaper as unknown as { once(event: "exit", listener: () => void): void }).once("exit", () =>
      resolve(),
    );
  });
  assert.ok(
    Buffer.byteLength(enginePaths(home).socket) <= 103,
    `${root} is too long for the engine socket: set a shorter TMPDIR`,
  );
  for (const dir of [films, join(root, "tmp")]) mkdirSync(dir);

  // Inherited by the CLI, the engine and everything it starts. The proxy leads nowhere, so a
  // step that needs the network fails instead of downloading.
  const inherited: Record<string, string> = {
    [MARK]: root,
    TMPDIR: join(root, "tmp"),
    UV_OFFLINE: "1",
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: "http://127.0.0.1:9",
    HTTPS_PROXY: "http://127.0.0.1:9",
    NO_PROXY: "127.0.0.1,localhost",
  };
  const before = Object.keys(inherited).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, inherited);

  let peak = 0;
  const look = setInterval(() => {
    execFile("du", ["-sk", root], (_, stdout) => {
      peak = Math.max(peak, Number.parseInt(stdout, 10) || 0);
    });
  }, 2_000);

  return {
    root,
    home,
    films,
    peakKb: () => peak,
    engine: () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [EARLIER, "serve"], {
          env: { ...process.env, FRAMEVISE_HOME: home },
          stdio: ["ignore", "pipe", "inherit"],
        });
        const ended = child as unknown as { once(event: string, listener: () => void): void };
        for (const event of ["error", "exit"]) {
          ended.once(event, () => reject(new Error("the engine of the walk did not start")));
        }
        child.stdout.once("data", () => resolve());
      }),
    close: async () => {
      clearInterval(look);
      reaper.stdin?.end();
      await reaped;
      // Another test file may share this process: it must not find a folder that is gone.
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    },
  };
}

export interface Film {
  dir: string;
  /** Runs the CLI in the film; the caller judges the exit code. */
  run(...args: string[]): Promise<Run>;
  /** Runs the CLI and fails with its whole answer unless it exits 0. */
  ok(...args: string[]): Promise<Json>;
  /** Runs the CLI and fails unless it is refused with this exit code. */
  refused(code: number, ...args: string[]): Promise<Json>;
  /** A render, mix, assemble or check: asks again until it is no longer pending. */
  job(...args: string[]): Promise<Json>;
  /** Submits a step and opens its gate. */
  gate(step: string, ...options: string[]): Promise<{ id: string; url: string }>;
  /** Copies one step's files of the fixture into the film, as the agent writes them. */
  write(step: string): void;
  /** Changes one JSON file of the film. */
  edit<T>(path: string, change: (value: T) => void): void;
}

export async function newFilm(session: Session, slug: string): Promise<Film> {
  const idea = join(FIXTURE, "idea.md");
  const args = ["new", slug, "--format", "9x16", "--idea", idea, "--dir", session.films, "--json"];
  // Its fixture is of HyperFrames pages.
  args.push("--pages", "hyperframes");
  const made = await framevise(args, session.films, session.home);
  assert.equal(made.code, 0, made.stdout + made.stderr);
  const { dir } = made.json as { dir: string };
  const skeleton = JSON.parse(readFileSync(join(dir, "film.json"), "utf8")) as Json;

  const run = (...args: string[]) =>
    framevise([...args, "--film", dir, "--json"], dir, session.home);
  const answered = async (code: number, args: string[]) => {
    const ran = await run(...args);
    const said = `framevise ${args.join(" ")} exited ${ran.code}: ${ran.stdout}${ran.stderr}`;
    assert.equal(ran.code, code, said);
    return ran.json as Json;
  };
  const ok = (...args: string[]) => answered(0, args);
  const edit = <T>(path: string, change: (value: T) => void) => {
    const value = JSON.parse(readFileSync(join(dir, path), "utf8")) as T;
    change(value);
    writeFileSync(join(dir, path), `${JSON.stringify(value, null, 2)}\n`);
  };

  return {
    dir,
    run,
    ok,
    refused: (code, ...args) => answered(code, args),
    job: async (...args) => {
      for (let i = 0; i < PENDING_MAX; i++) {
        const answer = await ok(...args);
        if (answer.status !== "pending") return answer;
      }
      throw new Error(`framevise ${args.join(" ")} is still pending`);
    },
    gate: async (step, ...options) => {
      const flags = options.flatMap((option) => ["--option", option]);
      const submitted = await ok("submit", step, ...flags);
      assert.equal(submitted.ok, true, JSON.stringify(submitted));
      const opened = await ok("gate", "open", step);
      assert.equal(opened.status, "pending");
      return { id: opened.gate_id as string, url: opened.url as string };
    },
    write: (step) => {
      const from = join(FIXTURE, step);
      assert.ok(existsSync(from), `no fixture ${step}`);
      cpSync(from, dir, { recursive: true });
      if (existsSync(join(from, "film.json"))) {
        // The film keeps its own name, and the renderer this framevise pins for a new film.
        edit<Json>("film.json", (film) => {
          Object.assign(film, { id: slug, title: slug, runners: skeleton.runners });
        });
      }
    },
    edit,
  };
}

/** The owner's decision through the room's route, as the desktop app sends it. */
export function decideInRoom(url: string, gateId: string, decision: Json): Promise<Json> {
  const at = new URL(url);
  const token = encodeURIComponent(at.searchParams.get("token") ?? "");
  const body = JSON.stringify(decision);
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        host: at.hostname,
        port: at.port,
        method: "POST",
        path: `/room/v0/gates/${encodeURIComponent(gateId)}/decide?token=${token}`,
        headers: { origin: ROOM_ORIGIN, "content-type": "application/json" },
        timeout: 60_000,
      },
      (reply) => {
        let text = "";
        reply.setEncoding("utf8");
        reply.on("data", (chunk: string) => {
          text += chunk;
        });
        reply.on("end", () => {
          if (reply.statusCode !== 200) reject(new Error(`the room: ${reply.statusCode} ${text}`));
          else resolve(JSON.parse(text) as Json);
        });
      },
    );
    sent.on("timeout", () => sent.destroy(new Error("the room did not answer")));
    sent.on("error", reject);
    sent.end(body);
  });
}
