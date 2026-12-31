/**
 * @framevise/engine/client: how the CLI and the desktop app talk to the engine (S2). Imports
 * @framevise/spec only, so clients never pull in server code.
 *
 * `connect()` reaches the engine on its Unix socket, starting it when none answers, and refuses an
 * engine of another protocol. Every answer is parsed with the spec's schemas; a refusal is thrown
 * as an `EngineError` carrying the engine's `ApiError` body as is.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import {
  ApiError,
  type AssembleRequest,
  AssembleResponse,
  type AssetAddRequest,
  AssetAddResponse,
  CheckAnswer,
  type CheckRequest,
  type ClipRequest,
  type CuesBuildRequest,
  CuesBuildResponse,
  EngineInfo,
  type FinishedRequest,
  type GateDecideRequest,
  GateDecideResponse,
  type GateLinkRequest,
  GateLinkResponse,
  type GateOpenRequest,
  GateOpenResponse,
  type GateWaitRequest,
  GateWaitResponse,
  HostAnswer,
  type HostEvent,
  type HostListenRequest,
  HostListenResponse,
  type ImportRequest,
  ImportResponse,
  type JobCancelRequest,
  JobCancelResponse,
  MakeStarted,
  type MakeWaitRequest,
  MakeWaitResponse,
  type MixRequest,
  MixResponse,
  type NewFilmRequest,
  NewFilmResponse,
  type NextRequest,
  Note,
  type NoteReadyRequest,
  type PictureRequest,
  PROTOCOL,
  type RenderRequest,
  RenderResponse,
  RoomFinished,
  type SayRequest,
  type StatusRequest,
  StatusResponse,
  Step,
  type StepChangeRequest,
  StepNow,
  type StepShowRequest,
  StepShowResponse,
  type StepWaitRequest,
  StepWaitResponse,
  type StepWhichRequest,
  StepWhichResponse,
  StepWritten,
  type StepYesRequest,
  type SubmitRequest,
  SubmitResponse,
  TeamAnswered,
  type TeamAnswerRequest,
  ToolSuggested,
  type ToolSuggestRequest,
  type ToolsRequest,
  ToolsResponse,
  type VoiceJobRequest,
  VoiceJobResponse,
} from "@framevise/spec";
import {
  claimStart,
  dropDotenv,
  EngineExitedError,
  engineCommand,
  nameStart,
  START_MS,
  STOP_MS,
  startEngine,
} from "./autostart.ts";
import { codeOf } from "./code.ts";
import { EngineSilentError, EngineUnavailableError, send } from "./http.ts";
import { type EnginePaths, enginePaths } from "./paths.ts";
import { registeredDirs } from "./registry.ts";
import { BUILT } from "./shipped.ts";

export { START_MS } from "./autostart.ts";
export { exportName } from "./export.ts";
export {
  audioFault,
  getTool,
  type ToolPlan,
  toolFolder,
  toolPlan,
  withTools,
} from "./fetched.ts";
export { EngineUnavailableError } from "./http.ts";
export {
  dropKept,
  keepLibraries,
  librariesFault,
  librariesIn,
  putBack,
} from "./libraries.ts";
export {
  DEFAULT_HOME,
  type EnginePaths,
  engineHome,
  enginePaths,
  librariesFolder,
} from "./paths.ts";
export { unfit } from "./place.ts";
export {
  type Registry,
  type RegistryEntry,
  registeredDirs,
  registeredWithId,
  registerFilm,
  unregisterFilm,
  writeRegistry,
} from "./registry.ts";
export { audioTools, BUILT, SHIPPED, VERSION } from "./shipped.ts";

/**
 * What `bun` takes before a script so that the folder it is run in gives it nothing: no `.env`, no
 * `bunfig.toml` preload, and no `tsconfig.json` or `jsconfig.json` `paths`, which would swap the
 * script for a file of that folder.
 */
export const RUN_FLAGS: readonly string[] = [
  "--no-env-file",
  "--config=/dev/null",
  "--tsconfig-override=/dev/null",
];

/** The same for `bun build --compile`. Every build of the command or the engine must pass these. */
export const COMPILE_FLAGS: readonly string[] = [
  "--no-compile-autoload-dotenv",
  "--no-compile-autoload-bunfig",
  "--no-compile-autoload-tsconfig",
  "--no-compile-autoload-package-json",
];

/**
 * True when Bun was told by `RUN_FLAGS` to take nothing from the folder, and was given no
 * `--env-file` that could name a file there. A compiled binary is trusted to have been built with
 * `COMPILE_FLAGS`.
 */
function folderShut(): boolean {
  const args = process.execArgv;
  const envFile = args.some((arg) => arg === "--env-file" || arg.startsWith("--env-file="));
  return BUILT || (!envFile && RUN_FLAGS.every((flag) => args.includes(flag)));
}

/**
 * `dropDotenv`, for a run Bun may have loaded a `.env` into. With the folder shut the environment is
 * the user's own, so nothing of it is read, deleted or said.
 */
export function dropFolderSettings(env: NodeJS.ProcessEnv): string | undefined {
  return folderShut() ? undefined : dropDotenv(env);
}

/** `startEngine`, with `RUN_FLAGS` for an engine run from source. */
function start(engine: readonly string[] | undefined, paths: EnginePaths): Promise<never> {
  const shut = folderShut();
  const [program = "", ...args] = engine ?? engineCommand(process.env, shut);
  const source = program === process.execPath && process.versions.bun && !BUILT;
  const command = [program, ...(source ? RUN_FLAGS : []), ...args];
  return startEngine(command, paths, shut, (pid) => nameStart(paths, pid));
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
  /** How long to wait for a started engine to answer (default `START_MS`). */
  startTimeoutMs?: number;
  /** Called once when an engine is still starting after `SLOW_MS`. */
  onSlow?: () => void;
  /**
   * Takes an engine that runs other code than `engine` would for an old one: it is stopped and the
   * right one started, unless it is making something. Hears what is done about it, in one line.
   */
  onOther?: (line: string) => void;
}

export interface EngineClient {
  readonly paths: EnginePaths;
  info(): Promise<EngineInfo>;
  /** Where a new film stands; of an earlier one the step to do now, or null once all are done. */
  next(request: NextRequest): Promise<Step | StepNow | null>;
  /** Checks and copies a step's sheet and shows it to the user. */
  stepShow(request: StepShowRequest): Promise<StepShowResponse>;
  /** The user's yes from the chat, in his words. */
  stepYes(request: StepYesRequest): Promise<StepWritten>;
  stepChange(request: StepChangeRequest): Promise<StepWritten>;
  /** Holds until the user answers what was shown; `pending` means ask again. */
  stepWait(request: StepWaitRequest): Promise<StepWaitResponse>;
  /** What the Director says to the user in the app. */
  stepAnswer(request: TeamAnswerRequest): Promise<TeamAnswered>;
  /** Suggests a tool to the user, who alone installs it. */
  suggest(request: ToolSuggestRequest): Promise<ToolSuggested>;
  /** The new film meant in a folder. */
  stepWhich(request: StepWhichRequest): Promise<StepWhichResponse>;
  /** The files of a film that has its last yes; those that are not there yet are being made. */
  finished(request: FinishedRequest): Promise<RoomFinished>;
  /** Starts a picture or a strip of a page. */
  makePicture(request: PictureRequest): Promise<MakeStarted>;
  /** Starts a clip of a page, or its whole film. */
  makeClip(request: ClipRequest): Promise<MakeStarted>;
  /** Starts a spoken line. */
  makeSay(request: SayRequest): Promise<MakeStarted>;
  /** Holds until a maker's job has ended; `pending` means ask again. */
  makeWait(request: MakeWaitRequest): Promise<MakeWaitResponse>;
  /** What a host's hook or plugin asks. */
  host(event: HostEvent): Promise<HostAnswer>;
  /** Holds until there is a note for a conversation at rest; `pending` means ask again. */
  hostListen(request: HostListenRequest): Promise<HostListenResponse>;
  submit(request: SubmitRequest): Promise<SubmitResponse>;
  gateOpen(request: GateOpenRequest): Promise<GateOpenResponse>;
  /** Where the named gate, or the one waiting on a film, is read. It opens nothing. */
  gateLink(request: GateLinkRequest): Promise<GateLinkResponse>;
  gateWait(request: GateWaitRequest): Promise<GateWaitResponse>;
  gateDecide(request: GateDecideRequest): Promise<GateDecideResponse>;
  status(request: StatusRequest): Promise<StatusResponse>;
  /** The programs films need, and which are on this computer. */
  tools(request: ToolsRequest): Promise<ToolsResponse>;
  /** Marks an open note ready for the owner, with its fix. */
  noteReady(request: NoteReadyRequest): Promise<Note>;
  /** Renders beats or styleframe stills; `pending` means make the same request again. */
  render(request: RenderRequest): Promise<RenderResponse>;
  /** Makes the film's or a beat's video; `pending` means make the same request again. */
  assemble(request: AssembleRequest): Promise<AssembleResponse>;
  /** Mixes the film's or a beat's sound; `pending` means make the same request again. */
  mix(request: MixRequest): Promise<MixResponse>;
  /** Makes a film's spoken take; `pending` means make the same request again. */
  voice(request: VoiceJobRequest): Promise<VoiceJobResponse>;
  /** Stops one of a film's jobs. */
  jobCancel(request: JobCancelRequest): Promise<JobCancelResponse>;
  /** Runs the film's checks; `pending` means ask again with the run it names. */
  check(request: CheckRequest): Promise<CheckAnswer>;
  /** Copies a file, or one of the engine's effects, into a film and records it. */
  assetAdd(request: AssetAddRequest): Promise<AssetAddResponse>;
  /** Writes the film's `cues.json`. */
  cuesBuild(request: CuesBuildRequest): Promise<CuesBuildResponse>;
  /** Imports a lab folder into a new film folder, registered and journaled by the engine. */
  import(request: ImportRequest): Promise<ImportResponse>;
  /** Makes a film folder with its skeleton, registered in film mode. */
  newFilm(request: NewFilmRequest): Promise<NewFilmResponse>;
}

const POLL_MS = 50;
/** So long a start is not worth a word. */
const SLOW_MS = 2_000;

/**
 * Connects to the engine in `home`. When none answers and `autostart` allows, starts one (unless
 * another client is already starting it) and waits until it answers.
 */
export async function connect(options: ConnectOptions = {}): Promise<EngineClient> {
  const paths = enginePaths(options.home);
  const client = clientOn(paths);
  const timeout = options.startTimeoutMs ?? START_MS;
  let deadline = Date.now() + timeout;
  let started: Promise<never> | undefined;
  let claimed = false;
  /** Our wait is over, and the engine we started still starts: the others wait on for it. */
  let left = false;
  const { onOther } = options;
  const slow = Date.now() + SLOW_MS;
  let { onSlow } = options;
  try {
    for (;;) {
      try {
        const { pid } = await (started ? Promise.race([client.info(), started]) : client.info());
        if (started || !onOther || options.autostart === false || Date.now() >= deadline) {
          return client;
        }
        const command = options.engine ?? engineCommand(process.env, folderShut());
        if (!isOther(paths, pid, codeOf(command))) return client;
        const busy = await makes(paths);
        if (busy.length > 0) {
          onOther(
            "framevise was updated, and its engine still runs as it was before, because it is making " +
              `something: ${busy.join(", ")}. The first command after that starts the new one.`,
          );
          return client;
        }
        // Only one command stops it, and starts the right one below. The others wait for that.
        claimed ||= claimStart(paths, pid);
        if (claimed) {
          onOther("framevise was updated: its engine is started anew.");
          await end(pid, Date.now() + STOP_MS);
          deadline = Date.now() + timeout;
        } else {
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          continue;
        }
      } catch (e) {
        // The engine we started is gone: another one may have taken the home, or none will.
        if (e instanceof EngineExitedError) return await answering(client, e, paths);
        if (!(e instanceof EngineUnavailableError) || options.autostart === false) throw e;
        if (Date.now() >= deadline) {
          left = started !== undefined;
          throw new EngineUnavailableError(
            `the engine did not answer on ${paths.socket} in time; see ${paths.log}`,
          );
        }
        if (!claimed) {
          claimed = claimStart(paths);
          // Another client's engine may have answered just before its claim was free: ask again.
          if (claimed) continue;
        }
      }
      if (onSlow && Date.now() >= slow) {
        onSlow();
        onSlow = undefined;
      }
      if (!started && claimed) {
        started = start(options.engine, paths);
        started.catch(() => {}); // raced above; an error after the engine answered is moot
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    if (claimed && !left) rmSync(paths.starting, { force: true });
  }
}

/**
 * Whether the engine `pid` was started from other code than `code`. One from before engines wrote it
 * down is; where either cannot be known, none is.
 */
function isOther(paths: EnginePaths, pid: number, code: string | undefined): boolean {
  if (code === undefined) return false;
  try {
    const lock = JSON.parse(readFileSync(paths.lock, "utf8")) as { pid?: unknown; code?: unknown };
    return lock.pid === pid && lock.code !== null && lock.code !== code;
  } catch {
    return false;
  }
}

/**
 * What the engine is making now, film by film, and the tool it installs, which its end would stop
 * half way: read as it is, since an older one may say it otherwise.
 */
async function makes(paths: EnginePaths): Promise<string[]> {
  const all = registeredDirs(paths.home).map(async (film) => {
    const { body } = await send(paths.socket, "POST", "/v0/status", { film });
    const { film: name, jobs } = (body ?? {}) as { film?: unknown; jobs?: unknown };
    // A film whose folder is gone makes nothing.
    const some = (Array.isArray(jobs) ? jobs : []) as { kind?: unknown; status?: unknown }[];
    const now = some.filter(({ status }) => status === "queued" || status === "running");
    return now.length > 0 ? [`${name} (${now.map(({ kind }) => kind).join(", ")})`] : [];
  });
  const { body } = await send(paths.socket, "POST", "/v0/tools", {});
  const { tools } = (body ?? {}) as { tools?: unknown };
  const installs = ((Array.isArray(tools) ? tools : []) as { name?: unknown; state?: unknown }[])
    .filter(({ state }) => state === "installing")
    .map(({ name }) => `${name} (install)`);
  return [...(await Promise.all(all)).flat(), ...installs];
}

/** Asks the engine `pid` to stop, and waits until it has. */
async function end(pid: number, deadline: number): Promise<void> {
  for (let signal: "SIGTERM" | 0 = "SIGTERM"; ; signal = 0) {
    try {
      process.kill(pid, signal);
    } catch {
      return;
    }
    if (Date.now() >= deadline) {
      throw new EngineUnavailableError(`the engine that ran before (${pid}) does not stop`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** How long an engine that is to be stopped has to say its number. */
const ANSWER_MS = 10_000;

/** The number of the engine that answers in this home, whatever its version; undefined when none does. */
async function answers(paths: EnginePaths): Promise<number | undefined> {
  try {
    const { body } = await send(paths.socket, "GET", "/v0/info", undefined, ANSWER_MS);
    const { pid } = (body ?? {}) as { pid?: unknown };
    return typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch (e) {
    if (e instanceof EngineUnavailableError) return undefined;
    // On a path that is too long no engine can run.
    if (e instanceof Error && e.name === "SocketPathError") return undefined;
    throw e instanceof EngineSilentError ? unheard(paths) : e;
  }
}

/** The engine that `engine.lock` names, when it still runs: its number may be another program's by now. */
function locked(paths: EnginePaths): number | undefined {
  try {
    const { pid } = JSON.parse(readFileSync(paths.lock, "utf8")) as { pid?: unknown };
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
    const args = ["-ww", "-o", "command=", "-p", String(pid)];
    const command = execFileSync("/bin/ps", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return /(engine\/src\/main\.ts|framevise|framevise-engine) serve\s*$/.test(command)
      ? pid
      : undefined;
  } catch {
    return undefined;
  }
}

function unheard(paths: EnginePaths): EngineUnavailableError {
  const pid = locked(paths);
  const how = pid === undefined ? "Restart the Mac" : `Stop it with kill ${pid}`;
  return new EngineUnavailableError(
    `framevise's engine runs and does not answer. ${how}, then run this again.`,
  );
}

/** What the engine of `home` is making now, film by film; nothing where none answers. */
export async function engineMakes(home: string): Promise<string[]> {
  const paths = enginePaths(home);
  return (await answers(paths)) === undefined ? [] : makes(paths);
}

/**
 * Asks the engine of `home` to stop, as a person's Mac does when it is switched off, and waits until
 * it has. No client starts another one there until what this returns is called. Throws, with nothing
 * changed, where one is just starting, does not answer or does not stop: only a process that
 * answered as this home's engine is ever signalled.
 */
export async function stopEngine(home: string): Promise<() => void> {
  const paths = enginePaths(home);
  if (!existsSync(home)) return () => {};
  const pid = await answers(paths);
  if (!claimStart(paths, pid)) {
    throw new EngineUnavailableError(
      "framevise is starting just now. Wait until it has, then run this again.",
    );
  }
  const release = () => rmSync(paths.starting, { force: true });
  try {
    if (pid !== undefined) await end(pid, Date.now() + STOP_MS);
    else if (locked(paths) !== undefined) throw unheard(paths);
  } catch (e) {
    release();
    throw e;
  }
  return release;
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

  /**
   * An engine started before this client was installed speaks the same protocol and lacks what was
   * added since, so it is told apart by what it answers: no such route, or a field left out.
   */
  const outdated = async () => {
    const { pid } = EngineInfo.parse(await call("GET", "/v0/info"));
    return new Error(
      "the engine that is running is older than this framevise. First run framevise status in " +
        "each film you have work in, until no job is queued or running (stopping cancels them); " +
        `then stop it with kill ${pid} and run the command again`,
    );
  };
  /** `post`, to a route an older engine may lack. */
  const added = async (path: string, body: unknown) => {
    try {
      return await post(path, body);
    } catch (e) {
      if (e instanceof EngineError && e.body.message?.startsWith("no route ")) {
        throw await outdated();
      }
      throw e;
    }
  };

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
      if (body === null) return null;
      return StepNow.safeParse(body).data ?? Step.parse(body);
    },
    stepShow: async (request) => StepShowResponse.parse(await added("steps/show", request)),
    stepYes: async (request) => StepWritten.parse(await added("steps/yes", request)),
    stepChange: async (request) => StepWritten.parse(await added("steps/change", request)),
    stepWait: async (request) => StepWaitResponse.parse(await added("steps/wait", request)),
    stepAnswer: async (request) => TeamAnswered.parse(await added("steps/answer", request)),
    suggest: async (request) => ToolSuggested.parse(await added("steps/suggest", request)),
    stepWhich: async (request) => StepWhichResponse.parse(await added("steps/which", request)),
    finished: async (request) => {
      try {
        return RoomFinished.parse(await added("finished", request));
      } catch (e) {
        // An older engine knows no more than the film.
        const refused = e instanceof EngineError && e.body.error === "validation";
        throw refused && Object.keys(request).length > 1 ? await outdated() : e;
      }
    },
    makePicture: async (request) => MakeStarted.parse(await added("make/picture", request)),
    makeClip: async (request) => MakeStarted.parse(await added("make/clip", request)),
    makeSay: async (request) => MakeStarted.parse(await added("make/say", request)),
    makeWait: async (request) => MakeWaitResponse.parse(await added("make/wait", request)),
    host: async (event) => HostAnswer.parse(await added("host", event)),
    hostListen: async (request) => HostListenResponse.parse(await added("host/listen", request)),
    submit: async (request) => SubmitResponse.parse(await post("submit", request)),
    gateOpen: async (request) => {
      const body = await post("gate/open", request);
      if ((body as { link?: unknown }).link === undefined) throw await outdated();
      return GateOpenResponse.parse(body);
    },
    gateLink: async (request) => GateLinkResponse.parse(await added("gate/link", request)),
    gateWait: async (request) => GateWaitResponse.parse(await post("gate/wait", request)),
    noteReady: async (request) => Note.parse(await added("note/ready", request)),
    import: async (request) => ImportResponse.parse(await post("import", request)),
    newFilm: async (request) => NewFilmResponse.parse(await post("films/new", request)),
    gateDecide: async (request) => GateDecideResponse.parse(await post("gate/decide", request)),
    status: async (request) => StatusResponse.parse(await post("status", request)),
    tools: async (request) => ToolsResponse.parse(await added("tools", request)),
    render: async (request) => RenderResponse.parse(await post("render", request)),
    assemble: async (request) => AssembleResponse.parse(await post("assemble", request)),
    mix: async (request) => MixResponse.parse(await post("mix", request)),
    voice: async (request) => VoiceJobResponse.parse(await added("job/voice", request)),
    jobCancel: async (request) => JobCancelResponse.parse(await added("job/cancel", request)),
    check: async (request) => CheckAnswer.parse(await post("check", request)),
    assetAdd: async (request) => AssetAddResponse.parse(await added("asset/add", request)),
    cuesBuild: async (request) => CuesBuildResponse.parse(await post("cues/build", request)),
  };
}
