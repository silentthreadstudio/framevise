/**
 * @framevise/engine/client: how the CLI and the desktop app talk to the engine (S2). Imports
 * @framevise/spec only, so clients never pull in server code.
 *
 * `connect()` reaches the engine on its Unix socket, starting it when none answers, and refuses an
 * engine of another protocol. Every answer is parsed with the spec's schemas; a refusal is thrown
 * as an `EngineError` carrying the engine's `ApiError` body as is.
 */

import { rmSync } from "node:fs";
import {
  ApiError,
  EngineInfo,
  type GateDecideRequest,
  GateDecideResponse,
  type GateOpenRequest,
  GateOpenResponse,
  type GateWaitRequest,
  GateWaitResponse,
  type ImportRequest,
  ImportResponse,
  type NewFilmRequest,
  NewFilmResponse,
  type NextRequest,
  PROTOCOL,
  type RenderRequest,
  RenderResponse,
  type StatusRequest,
  StatusResponse,
  Step,
  type SubmitRequest,
  SubmitResponse,
} from "@framevise/spec";
import {
  claimStart,
  dropDotenv,
  EngineExitedError,
  engineCommand,
  SECRET_NAMES,
  startEngine,
} from "./autostart.ts";
import { EngineUnavailableError, send } from "./http.ts";
import { type EnginePaths, enginePaths } from "./paths.ts";

export { EngineUnavailableError } from "./http.ts";
export { DEFAULT_HOME, type EnginePaths, engineHome, enginePaths } from "./paths.ts";
export {
  type Registry,
  type RegistryEntry,
  registeredWithId,
  registerFilm,
  unregisterFilm,
  writeRegistry,
} from "./registry.ts";

/**
 * What `bun build --compile` takes so that a binary loads no `.env` or `bunfig.toml` of the folder
 * it is run in. Every build of the command or the engine passes these.
 */
export const COMPILE_FLAGS: readonly string[] = [
  "--no-compile-autoload-dotenv",
  "--no-compile-autoload-bunfig",
];

/** What a user may have kept in a `.env`, expecting `framevise` to read it. */
const SETTINGS = [
  "FRAMEVISE_HOME",
  "FRAMEVISE_ENGINE",
  "CLAUDE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  ...SECRET_NAMES,
];

/**
 * `dropDotenv` for a command, which Bun was told to load no `.env` into: the line it returns also
 * names a setting that only the file holds, so whoever relied on it is told.
 */
export function dropFolderSettings(env: NodeJS.ProcessEnv): string | undefined {
  const asked = { ...Object.fromEntries(SETTINGS.map((name) => [name, ""])), ...env };
  const dropped = dropDotenv(asked);
  for (const name of Object.keys(env)) if (!Object.hasOwn(asked, name)) delete env[name];
  return dropped;
}

/** The engine refused or failed a request; `body` is its `ApiError`, `status` the HTTP status. */
export class EngineError extends Error {
  override name = "EngineError";
  readonly status: number;
  readonly body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.message ?? body.hint ?? body.error);
    this.status = status;
    this.body = body;
  }
}

export interface ConnectOptions {
  /** The engine home; defaults to `FRAMEVISE_HOME` or the user's default. */
  home?: string;
  /** Start the engine when none answers (default true). */
  autostart?: boolean;
  /** The command that starts the engine; defaults to `engineCommand()`. */
  engine?: readonly string[];
  /** How long to wait for a started engine to answer (default 10 s). */
  startTimeoutMs?: number;
}

export interface EngineClient {
  readonly paths: EnginePaths;
  info(): Promise<EngineInfo>;
  /** The step to do now, or null once every stage is done. */
  next(request: NextRequest): Promise<Step | null>;
  submit(request: SubmitRequest): Promise<SubmitResponse>;
  gateOpen(request: GateOpenRequest): Promise<GateOpenResponse>;
  gateWait(request: GateWaitRequest): Promise<GateWaitResponse>;
  gateDecide(request: GateDecideRequest): Promise<GateDecideResponse>;
  status(request: StatusRequest): Promise<StatusResponse>;
  /** Renders beats or styleframe stills; `pending` means make the same request again. */
  render(request: RenderRequest): Promise<RenderResponse>;
  /** Imports a lab folder into a new film folder, registered and journaled by the engine. */
  import(request: ImportRequest): Promise<ImportResponse>;
  /** Makes a film folder with its skeleton, registered in film mode. */
  newFilm(request: NewFilmRequest): Promise<NewFilmResponse>;
}

const POLL_MS = 50;

/**
 * Connects to the engine in `home`. When none answers and `autostart` allows, starts one (unless
 * another client is already starting it) and waits until it answers.
 */
export async function connect(options: ConnectOptions = {}): Promise<EngineClient> {
  const paths = enginePaths(options.home);
  const client = clientOn(paths);
  const timeout = options.startTimeoutMs ?? 10_000;
  const deadline = Date.now() + timeout;
  let started: Promise<never> | undefined;
  try {
    for (;;) {
      try {
        await (started ? Promise.race([client.info(), started]) : client.info());
        return client;
      } catch (e) {
        // The engine we started is gone: another one may have taken the home, or none will.
        if (e instanceof EngineExitedError) return await answering(client, e, paths);
        if (!(e instanceof EngineUnavailableError) || options.autostart === false) throw e;
        if (Date.now() >= deadline) {
          throw new EngineUnavailableError(
            `the engine did not answer on ${paths.socket} in time; see ${paths.log}`,
          );
        }
      }
      if (!started && claimStart(paths, timeout)) {
        started = startEngine(options.engine ?? engineCommand(), paths);
        started.catch(() => {}); // raced above; an error after the engine answered is moot
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    if (started) rmSync(paths.starting, { force: true });
  }
}

/** The client, when an engine answers after the one this client started exited. */
async function answering(
  client: EngineClient,
  exited: EngineExitedError,
  paths: EnginePaths,
): Promise<EngineClient> {
  try {
    await client.info();
    return client;
  } catch (e) {
    if (!(e instanceof EngineUnavailableError)) throw e;
    throw new EngineUnavailableError(`${exited.message} before it answered; see ${paths.log}`);
  }
}

/** A client of the engine whose socket is in `paths`; it starts nothing. */
export function clientOn(paths: EnginePaths): EngineClient {
  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const reply = await send(paths.socket, method, path, body);
    if (reply.status >= 200 && reply.status < 300) return reply.body;
    const refusal = ApiError.safeParse(reply.body);
    if (refusal.success) throw new EngineError(reply.status, refusal.data);
    throw new Error(
      `the engine failed ${method} ${path} (${reply.status}): ${JSON.stringify(reply.body)}`,
    );
  };
  const post = (path: string, body: unknown) => call("POST", `/v0/${path}`, body);

  return {
    paths,
    info: async () => {
      const body = await call("GET", "/v0/info");
      const protocol = (body as { protocol?: unknown } | undefined)?.protocol;
      if (protocol !== PROTOCOL) {
        throw new Error(
          `the engine speaks protocol ${String(protocol)}, this client ${PROTOCOL}: restart the engine`,
        );
      }
      return EngineInfo.parse(body);
    },
    next: async (request) => {
      const body = await post("next", request);
      return body === null ? null : Step.parse(body);
    },
    submit: async (request) => SubmitResponse.parse(await post("submit", request)),
    gateOpen: async (request) => GateOpenResponse.parse(await post("gate/open", request)),
    gateWait: async (request) => GateWaitResponse.parse(await post("gate/wait", request)),
    import: async (request) => ImportResponse.parse(await post("import", request)),
    newFilm: async (request) => NewFilmResponse.parse(await post("films/new", request)),
    gateDecide: async (request) => GateDecideResponse.parse(await post("gate/decide", request)),
    status: async (request) => StatusResponse.parse(await post("status", request)),
    render: async (request) => RenderResponse.parse(await post("render", request)),
  };
}
