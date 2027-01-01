/**
 * engine/api: the running engine. It takes the journal first, which admits one writer, so a second
 * engine started on the same home stops there and touches nothing. Then it opens the gate page on
 * 127.0.0.1 with a fresh session token, the room API beside it on the same listener, answers the
 * API on the Unix socket, and writes the lock file last, once it answers. It removes only the files
 * it put in the home (`owned.ts`), and ends once its socket or lock is no longer there
 * (`watch.ts`).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type EngineInfo, PROTOCOL } from "@framevise/spec";
import { ownCode } from "../client/code.ts";
import { SocketPathError, socketPathFault } from "../client/http.ts";
import { type EnginePaths, enginePaths } from "../client/paths.ts";
import { registeredDirs } from "../client/registry.ts";
import { audioTools, VERSION } from "../client/shipped.ts";
import { GROWING_KIND } from "../jobs/growing.ts";
import { CHUNKS_DIR } from "../jobs/index.ts";
import { runtimeSpawn } from "../jobs/proc/index.ts";
import { endLeft, writtenDown } from "../jobs/proc/left.ts";
import { type Journal, JournalBusyError, type OpenDb, openJournal } from "../journal/index.ts";
import { openFinished } from "../steps/finished.ts";
import { type Growing, openGrowing } from "../steps/growing.ts";
import { heardIn, openHost, openMemory, workIn } from "../steps/host.ts";
import { openMaking } from "../steps/making.ts";
import { openPictures, type Pictures } from "../steps/pictures.ts";
import type { PictureOf } from "../steps/preview.ts";
import { openSuggests } from "../steps/suggest.ts";
import { openWho, type Who } from "../steps/who.ts";
import { createTools, type Tools, type ToolsOptions } from "../tools/index.ts";
import { type Films, openFilms } from "./films.ts";
import { clearLeft, newName, type Owned, place } from "./owned.ts";
import { createPage, isWhole } from "./page.ts";
import { createEvents, createRoom, publishing, ROOM_PREFIX } from "./room/index.ts";
import { createApi } from "./server.ts";
import { type Listen, type Listener, runtimeListen } from "./transport/index.ts";
import { endEngine, type WatchOptions, watchFiles } from "./watch.ts";
import { createWork, type Work, type WorkOptions } from "./work.ts";

export { JournalBusyError, SocketPathError };

export const ENGINE_VERSION = VERSION;

/** The largest request body each listener takes: a decision form, and an API request. */
export const PAGE_MAX_BODY = 64 * 1024;
export const API_MAX_BODY = 1024 * 1024;
/**
 * What the page's listener takes in before it answers 413 itself. Its handlers refuse anything past
 * `PAGE_MAX_BODY`: a 413 from the listener has no CORS header, so the room could not read it.
 */
const PAGE_LISTEN_MAX = API_MAX_BODY;

export interface ServeOptions {
  /** The engine home; defaults to `FRAMEVISE_HOME` or the user's default. */
  home?: string;
  /** The transport; defaults to this runtime's. */
  listen?: Listen;
  /** Opens the journal's database; defaults to this runtime's. */
  openDb?: OpenDb;
  /** Where the engine logs; defaults to stderr. */
  log?: (message: string) => void;
  /** How renders run: the HyperFrames CLI and the machine; the real ones when absent. */
  work?: WorkOptions;
  /** How the engine looks for its socket and lock; the real pace and clock when absent. */
  watch?: WatchOptions;
  /** How programs are looked for and installed; a test stands in for them. */
  tools?: Partial<ToolsOptions>;
  /** Reads the picture that a page shows of itself; the real page when absent. */
  pictureOf?: PictureOf;
  /**
   * Makes new films in the order before the six steps, whose rules films that began with it still
   * keep: only a test asks for it.
   */
  earlierFilms?: boolean;
  /** How long nothing happens in a new film before nobody listens, for sure. */
  graceMs?: number;
  /** How long a sign of the team says that it works, where no host tells it. */
  signMs?: number;
  /** How much too late a look at a film comes when the computer slept (see steps/who.ts). */
  sleptMs?: number;
  /** How often the pictures of a new film are looked at while somebody works. */
  lookMs?: number;
}

export interface Engine {
  readonly info: EngineInfo;
  /** The gate page's TCP port on 127.0.0.1. */
  readonly pagePort: number;
  /**
   * Stops both listeners, removes the socket, the token, then the lock, as far as they are still
   * this engine's, and closes the journal.
   */
  stop(): Promise<void>;
}

const logToStderr = (message: string) => {
  console.error(`${new Date().toISOString()} framevise engine: ${message}`);
};

/**
 * How long a starting engine keeps asking for a busy journal. Two engines opening a new journal at
 * the same moment can both be refused (each sees the other's lock), so a refusal means another
 * engine holds it once a live engine's lock file is written, or once it lasts this long. Giving up
 * as soon as that lock appears also keeps a loser from taking over when the winner stops; a lock
 * left by a killed engine does not count.
 */
const TAKE_JOURNAL_MS = 1_500;

async function takeJournal(paths: EnginePaths, openDb?: OpenDb): Promise<Journal> {
  const deadline = Date.now() + TAKE_JOURNAL_MS;
  for (;;) {
    try {
      return openJournal(paths.journal, openDb);
    } catch (e) {
      if (!(e instanceof JournalBusyError) || liveLock(paths) || Date.now() >= deadline) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 90));
  }
}

/** Whether the lock file names a process that is still running. */
function liveLock(paths: EnginePaths): boolean {
  try {
    const { pid } = JSON.parse(readFileSync(paths.lock, "utf8")) as { pid?: unknown };
    if (typeof pid !== "number" || pid === process.pid) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The slugs of the films that go through the six steps; one that cannot load is left out. */
function newFilms(films: Films, home: string): string[] {
  return registeredDirs(home).flatMap((dir) => {
    try {
      const { slug, steps } = films.byDir(dir);
      return steps ? [slug] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Starts the engine on `home`; throws `JournalBusyError` when another engine holds it, and
 * `SocketPathError` when the home's path is too long for its socket.
 */
export async function serve(options: ServeOptions = {}): Promise<Engine> {
  const paths = enginePaths(options.home);
  const listen = options.listen ?? runtimeListen;
  const log = options.log ?? logToStderr;
  // Read first: what is on disk may be another by the time it answers.
  const code = ownCode();
  const fault = socketPathFault(paths.socket);
  if (fault) throw new SocketPathError(fault);
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  const events = createEvents();
  const memory = openMemory();
  /** Wakes the Director for a note, once there are films. */
  let toTeam = (_film: string, _time?: boolean) => {};
  /** Puts the files of a film there that got its last yes. */
  let finish = (_film: string) => {};
  const making = openMaking();
  let who: Who | undefined;
  let pictures: Pictures | undefined;
  let growing: Growing | undefined;
  // Every writer goes through this one, so the room hears of every change.
  const journal = publishing(await takeJournal(paths, options.openDb), (event) => {
    events.publish(event);
    if (event.type === "job") {
      making.saw(event.film, event.job);
      const { kind, status } = event.job;
      if (kind !== GROWING_KIND && (status === "running" || status === "queued")) {
        who?.came(event.film);
      }
    }
    if (event.type === "gate" && event.gate.stage === "cut") finish(event.film);
    if (event.type === "note" && event.note.to === "team" && !event.note.read) toTeam(event.film);
    if (event.type === "gate" && event.gate.status === "decided") {
      if (event.gate.decision.from === "app") who?.answered(event.film);
    }
    who?.look(event.film);
    pictures?.look(event.film);
    growing?.look(event.film);
  });
  const listeners: Listener[] = [];
  /** The socket, the token and the lock, in the order they are removed. */
  const files: { socket?: Owned; token?: Owned; lock?: Owned } = {};
  /** The private names this start gave a file: none is left when it fails or stops. */
  const made: string[] = [];
  const privateName = () => {
    const name = newName(paths.home);
    made.push(name);
    return name;
  };
  let work: Work | undefined;
  let tools: Tools | undefined;
  let unwatch = () => {};
  const cleanup = async () => {
    unwatch();
    who?.close();
    pictures?.close();
    growing?.close();
    events.close();
    memory.team.close();
    await Promise.all(listeners.map((l) => l.stop()));
    // Before the journal: cancelled jobs are recorded, and no render outlives the engine.
    await tools?.close();
    await work?.close();
    // The journal closes after the files are gone: until then no other engine can start on it. One
    // that started because the home was deleted has put its own files there, which stay.
    try {
      files.socket?.remove();
      files.token?.remove();
      for (const name of made) if (existsSync(name)) rmSync(name, { force: true });
      // Last, so that a missing lock means every file is gone.
      files.lock?.remove();
    } finally {
      journal.close();
    }
  };

  try {
    const info: EngineInfo = { protocol: PROTOCOL, version: ENGINE_VERSION, pid: process.pid };
    // The journal is ours, so a socket left here belongs to an engine that died.
    rmSync(paths.socket, { force: true });
    try {
      clearLeft(paths.home);
    } catch (e) {
      log(`old private files could not be cleared: ${e instanceof Error ? e.message : e}`);
    }
    // And what it left of a chunk it was drawing: no other engine draws while the journal is ours.
    const scratch = join(paths.home, CHUNKS_DIR);
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch (e) {
      log(`${scratch} could not be cleared: ${e instanceof Error ? e.message : e}`);
    }
    // Nor does a program of its jobs run on for nobody.
    const running = join(paths.home, "running.json");
    const ended = endLeft(running);
    if (ended > 0) log(`${ended} program(s) that an earlier engine left running were ended`);
    const token = randomBytes(32).toString("base64url");
    const tokenFile = privateName();
    writeFileSync(tokenFile, token, { mode: 0o600, flag: "wx" });
    files.token = place(tokenFile, paths.token);

    const suggests = openSuggests({
      journal,
      films: () => newFilms(films, paths.home),
      changed: (film) => events.publish({ type: "work", film, seq: journal.lastSeq(film) }),
      tell: (film) => toTeam(film),
    });
    const films: Films = openFilms({
      ...{ journal, suggests },
      heard: (film) => heardIn(journal, memory, film),
      registry: paths.registry,
      pictureOf: options.pictureOf,
      onProjectionError: (e) =>
        log(
          `the projection failed; the journal holds the change: ${e instanceof Error ? e.message : e}`,
        ),
      log,
    });
    toTeam = (slug, time) => {
      const { steps } = films.byGate(`${slug}.intent`);
      if (steps) memory.team.wrote({ slug, steps }, time);
    };
    const workers = openWho({
      ...{
        journal,
        memory,
        films,
        graceMs: options.graceMs,
        signMs: options.signMs,
        sleptMs: options.sleptMs,
      },
      changed: (film) => {
        events.publish({ type: "work", film, seq: journal.lastSeq(film) });
        pictures?.look(film);
        growing?.look(film);
      },
      timeEnds: (film) => toTeam(film, true),
    });
    who = workers;
    const watched = openPictures({
      ...{ journal, films, memory, whole: isWhole, log, lookMs: options.lookMs },
      works: (film) => workers.of(film)?.state === "working",
    });
    pictures = watched;
    const grows = openGrowing({
      ...{ journal, films, memory, whole: isWhole, log, lookMs: options.lookMs },
      scheduler: () => work?.scheduler,
      works: (film) => workers.of(film)?.state === "working",
      changed: (film) => events.publish({ type: "work", film, seq: journal.lastSeq(film) }),
    });
    growing = grows;
    const finished = openFinished({
      home: paths.home,
      journal,
      log,
      scheduler: () => work?.scheduler,
    });
    finish = (slug) => finished.make(films.byGate(`${slug}.cut`));
    const spawn = writtenDown(options.work?.spawn ?? runtimeSpawn, running);
    // Only now, with the journal ours, so that of two engines started at once one does it.
    const worker = audioTools(paths.home);
    const voice = { worker, ...options.work?.voice };
    const mix = { worker, ...options.work?.mix };
    const found = createTools({
      ...{ spawn, home: paths.home, audio: worker },
      changed: (tool, ended) => suggests.saw([tool], ended),
      ...options.tools,
    });
    tools = {
      ...found,
      list: async (again) => {
        const all = await found.list(again);
        suggests.saw(all.tools);
        return all;
      },
    };
    let pagePort = 0;
    const gatePage = createPage({
      journal,
      films,
      token,
      port: () => pagePort,
      maxBody: PAGE_MAX_BODY,
    });
    const room = createRoom({
      journal,
      films,
      events,
      home: paths.home,
      token,
      port: () => pagePort,
      maxBody: PAGE_MAX_BODY,
      log,
      work: (film, away) =>
        workIn(
          ...([journal, memory, film, making.of(film.slug)] as const),
          { ...watched.of(film), ...grows.of(film) },
          away,
        ),
      who: workers.of,
      finished,
      ...{ tools, suggests },
    });
    const page = await listen(
      { hostname: "127.0.0.1", port: 0, maxBody: PAGE_LISTEN_MAX },
      (request) => {
        // A Host that makes no URL (Bun builds one from it) is the page's to refuse, by its Host.
        const url = URL.canParse(request.url) ? new URL(request.url) : undefined;
        return url?.pathname.startsWith(ROOM_PREFIX) ? room(request) : gatePage(request);
      },
    );
    listeners.push(page);
    pagePort = page.port ?? 0;
    const hyperframes = { scratch, ...options.work?.hyperframes };
    work = createWork({ journal, log, ...options.work, mix, voice, spawn, hyperframes });
    const api = createApi({
      info,
      journal,
      films,
      work,
      voice,
      making,
      ...{ tools, suggests },
      home: paths.home,
      host: openHost({ journal, films, home: paths.home, memory, changed: workers.look }),
      team: memory.team,
      who: workers,
      finished,
      earlierFilms: options.earlierFilms,
      page: { origin: `http://127.0.0.1:${pagePort}`, token },
      log,
    });
    // Bound under a private name: stopping a listener removes whatever is at the name it bound.
    const socketFile = privateName();
    listeners.push(await listen({ unix: socketFile, maxBody: API_MAX_BODY }, api));
    chmodSync(socketFile, 0o600);
    files.socket = place(socketFile, paths.socket);

    const lock = { ...info, binary: process.execPath, code: code ?? null, page: pagePort };
    const lockFile = privateName();
    writeFileSync(lockFile, `${JSON.stringify(lock)}\n`, { mode: 0o600, flag: "wx" });
    files.lock = place(lockFile, paths.lock);
    let stopped: Promise<void> | undefined;
    const stop = () => {
      stopped ??= cleanup();
      return stopped;
    };
    unwatch = watchFiles(
      [files.socket, files.lock],
      (why) => endEngine(paths.home, why, stop, log),
      options.watch,
    );
    return { info, pagePort, stop };
  } catch (e) {
    await cleanup().catch(() => {});
    throw e;
  }
}
